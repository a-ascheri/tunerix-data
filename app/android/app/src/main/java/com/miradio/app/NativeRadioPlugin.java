package com.miradio.app;

import android.app.Activity;
import android.app.PictureInPictureParams;
import android.app.PendingIntent;
import android.app.RemoteAction;
import android.app.KeyguardManager;
import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.ActivityInfo;
import android.graphics.Rect;
import android.graphics.drawable.Icon;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.util.Base64;
import android.util.Rational;
import android.view.Window;
import android.view.Display;
import android.view.Surface;
import android.view.WindowManager;
import android.webkit.WebSettings;
import android.webkit.WebView;

import androidx.annotation.OptIn;
import androidx.core.content.ContextCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.session.MediaController;
import androidx.media3.session.SessionToken;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.common.util.concurrent.ListenableFuture;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Map;

/**
 * Puente entre la app web (JS) y RadioPlaybackService.
 *
 * Métodos:  play, pause, stop, setVolume, updateMetadata, getState
 *           + setFullscreen: la app gira a horizontal mientras dura el fullscreen del TV
 *             (la barra de sistema se esconde y el botón atrás sale de pantalla completa).
 *           + setPip: la web lo marca mientras hay una TV andando — con HOME la app entra
 *             en la ventana flotante (PiP) en vez de minimizarse (MainActivity consulta isPipWanted).
 * Eventos:  "state"    { state: loading | playing | paused | idle }
 *           "metadata" { title }       título que viene dentro del stream (ICY / ID3)
 *           "error"    { message, code }
 */
@CapacitorPlugin(name = "NativeRadio")
@OptIn(markerClass = UnstableApi.class)
public class NativeRadioPlugin extends Plugin {

    private final Handler main = new Handler(Looper.getMainLooper());
    private final List<Runnable> whenReady = new ArrayList<>();

    private ListenableFuture<MediaController> controllerFuture;
    private MediaController controller;

    private MediaItem currentItem;          // el último ítem enviado (tiene la URL)
    private String staticTitle = "";        // título fijo: nombre de la radio
    private String lastPushedTitle = "";    // último título que mandó la web (para no reenviarlo)
    private String lastState = "";
    private String lastMetaKey = "";        // última metadata aplicada: si no cambió nada, no se toca el ítem
    private boolean heartbeatOn = false;
    private static final long HEARTBEAT_MS = 15_000;

    // pantalla completa nativa en curso (la consulta MainActivity para el botón atrás)
    private static volatile boolean fsActive = false;
    // PiP (ventana flotante): true mientras la web tenga una TV sonando o cargando.
    // HOME lo consulta MainActivity para entrar en la ventana flotante en vez de minimizar.
    private static volatile boolean pipWanted = false;
    // Estado de la TV dentro del PiP: el botón play/pausa de la ventana lo refleja.
    private static volatile boolean pipPlaying = false;
    // Rectángulo del video (píxeles físicos) para que la animación de entrada/salida
    // del PiP nazca del propio reproductor (sourceRectHint).
    private static volatile Rect pipSourceRect = null;
    // Un único botón TOGGLE: el toque siempre hace algo, sin depender del ícono.
    private static final String PIP_TOGGLE = "tunerix.pip.TOGGLE";
    // Recibe los toques del botón play/pausa de la ventana flotante (broadcast propio).
    private BroadcastReceiver pipActionReceiver;
    // Pantalla apagada / equipo bloqueado: la web no puede confiar en Page Visibility
    // porque el WebView se reanuda a propósito para el PiP y para los controles.
    private BroadcastReceiver screenReceiver;
    private static volatile NativeRadioPlugin instance;
    // La actividad está en primer plano (no en PiP ni bloqueada). Los controles de la
    // notificación lo usan para decidir si el estado de YouTube debe simularse.
    private static volatile boolean foreground = false;
    // La TV HLS pasó a segundo plano al motor nativo (ExoPlayer): su notificación es la de medios de Media3, así
    // que la notificación propia de la TV se esconde y se ignoran sus actualizaciones hasta que vuelva a la web.
    private static volatile boolean tvNativeBg = false;

    // ---------- conexión con el servicio ----------

    @Override
    public void load() {
        instance = this;
        // La actividad puede recrearse dentro del mismo proceso: no arrastrar un PiP
        // marcado por la sesión anterior (HOME debe minimizar hasta que la web avise).
        pipWanted = false;
        pipPlaying = false;
        pipSourceRect = null;
        tvNativeBg = false;
        registerPipActions();
        registerScreenActions();
        // Limpia también los params que hayan quedado de la sesión anterior (auto-entrada).
        main.post(() -> { applyPipParams(); connect(); });
    }

    /** Botón único de la ventana flotante: cada toque llega como broadcast propio y se
        traduce a tunerix:pip-toggle (la web decide pausar o seguir). Así el botón nunca
        queda "muerto" si el ícono quedó desfasado. Se aceptan los eventos viejos por si
        el sistema conserva algún PendingIntent anterior. */
    private void registerPipActions() {
        if (android.os.Build.VERSION.SDK_INT < 26) return;
        try {
            pipActionReceiver = new BroadcastReceiver() {
                @Override
                public void onReceive(Context context, Intent intent) {
                    String action = intent != null ? intent.getAction() : null;
                    if (PIP_TOGGLE.equals(action)) {
                        evalJsAwake("window.dispatchEvent(new CustomEvent('tunerix:pip-toggle'))");
                    } else if ("tunerix.pip.PLAY".equals(action)) {
                        evalJsAwake("window.dispatchEvent(new CustomEvent('tunerix:pip-resume'))");
                    } else if ("tunerix.pip.PAUSE".equals(action)) {
                        evalJsAwake("window.dispatchEvent(new CustomEvent('tunerix:pip-pause'))");
                    }
                }
            };
            IntentFilter f = new IntentFilter(PIP_TOGGLE);
            f.addAction("tunerix.pip.PLAY");
            f.addAction("tunerix.pip.PAUSE");
            ContextCompat.registerReceiver(getContext(), pipActionReceiver, f, ContextCompat.RECEIVER_NOT_EXPORTED);
        } catch (Throwable t) {
            pipActionReceiver = null;   // sin botón: la ventana sigue funcionando
        }
    }

    /** Escucha el bloqueo/desbloqueo real del equipo y se lo avisa a la web. */
    private void registerScreenActions() {
        try {
            screenReceiver = new BroadcastReceiver() {
                @Override
                public void onReceive(Context context, Intent intent) {
                    String action = intent != null ? intent.getAction() : null;
                    if (Intent.ACTION_SCREEN_OFF.equals(action)) {
                        dispatchScreenState(false, false);
                    } else if (Intent.ACTION_SCREEN_ON.equals(action)) {
                        dispatchScreenState(true, !isKeyguardLocked());
                    } else if (Intent.ACTION_USER_PRESENT.equals(action)) {
                        dispatchScreenState(true, true);
                    }
                }
            };
            IntentFilter f = new IntentFilter(Intent.ACTION_SCREEN_OFF);
            f.addAction(Intent.ACTION_SCREEN_ON);
            f.addAction(Intent.ACTION_USER_PRESENT);
            ContextCompat.registerReceiver(getContext(), screenReceiver, f, ContextCompat.RECEIVER_NOT_EXPORTED);
        } catch (Throwable t) {
            screenReceiver = null;
        }
    }

    private static boolean isKeyguardLocked() {
        try {
            NativeRadioPlugin p = instance;
            Context ctx = p != null ? p.getContext() : null;
            if (ctx != null) {
                KeyguardManager km = (KeyguardManager) ctx.getSystemService(Context.KEYGUARD_SERVICE);
                return km != null && km.isKeyguardLocked();
            }
        } catch (Throwable ignored) {}
        return true;
    }

    /** Avisa a la web si la pantalla está encendida y si el equipo ya se desbloqueó. */
    static void dispatchScreenState(boolean screenOn, boolean unlocked) {
        NativeRadioPlugin p = instance;
        if (p == null) return;
        p.evalJsAwake("window.dispatchEvent(new CustomEvent('tunerix:screen',{detail:{on:"
                + screenOn + ",unlocked:" + unlocked + "}}))");
    }

    /** Consulta el estado real del equipo y lo despacha (al volver a la actividad). */
    static void dispatchScreenFromSystem() {
        NativeRadioPlugin p = instance;
        if (p == null) return;
        boolean screenOn = true;
        try {
            Context ctx = p.getContext();
            if (ctx != null) {
                PowerManager pm = (PowerManager) ctx.getSystemService(Context.POWER_SERVICE);
                if (pm != null) screenOn = pm.isInteractive();
            }
        } catch (Throwable ignored) {}
        dispatchScreenState(screenOn, screenOn && !isKeyguardLocked());
    }

    /** MainActivity avisa si la app está en primer plano (falso en PiP o bloqueada). */
    static void setForeground(boolean f) {
        foreground = f;
    }

    private void connect() {
        if (controller != null || controllerFuture != null) return;
        Context ctx = getContext();
        SessionToken token = new SessionToken(ctx, new ComponentName(ctx, RadioPlaybackService.class));
        final ListenableFuture<MediaController> future = new MediaController.Builder(ctx, token).buildAsync();
        controllerFuture = future;
        future.addListener(() -> {
            try {
                controller = future.get();
                controller.addListener(playerListener);
                List<Runnable> run = new ArrayList<>(whenReady);
                whenReady.clear();
                for (Runnable r : run) r.run();
            } catch (Exception e) {
                controllerFuture = null;   // la próxima llamada vuelve a intentar
                notifyError("No se pudo conectar con el reproductor: " + e.getMessage(), -1);
            }
        }, ContextCompat.getMainExecutor(ctx));
    }

    /** Ejecuta la acción en el hilo principal en cuanto el controlador esté conectado. */
    private void withController(Runnable action) {
        main.post(() -> {
            if (controller != null) {
                action.run();
            } else {
                whenReady.add(action);
                connect();
            }
        });
    }

    @Override
    protected void handleOnDestroy() {
        if (pipActionReceiver != null) {
            try { getContext().unregisterReceiver(pipActionReceiver); } catch (Throwable ignored) {}
            pipActionReceiver = null;
        }
        if (screenReceiver != null) {
            try { getContext().unregisterReceiver(screenReceiver); } catch (Throwable ignored) {}
            screenReceiver = null;
        }
        main.post(() -> {
            main.removeCallbacks(heartbeat);
            heartbeatOn = false;
            // La notificación de TV la controla el WebView: si la actividad se destruye,
            // no debe quedar un reproductor de TV huérfano en el panel de control.
            Context ctx = getContext();
            if (ctx != null) TvPlaybackService.hide(ctx);
            // Soltar el controlador NO detiene la reproducción: el servicio sigue solo
            if (controller != null) {
                controller.removeListener(playerListener);
                controller.release();
                controller = null;
            } else if (controllerFuture != null) {
                MediaController.releaseFuture(controllerFuture);
            }
            controllerFuture = null;

            // La app se recarga: si quedó en pantalla completa nativa, volver a portrait
            exitFullscreenInternal();
        });
        instance = null;
        super.handleOnDestroy();
    }

    // ---------- métodos para JS ----------

    @PluginMethod
    public void play(PluginCall call) {
        final String url = call.getString("url");
        if (url == null || url.isEmpty()) {
            call.reject("Falta la URL");
            return;
        }
        final String id = call.getString("id", "");
        final String title = call.getString("title", "");
        final String artist = call.getString("artist", "");
        final String album = call.getString("album", "");
        final byte[] artwork = decodeImage(call.getString("artwork", ""));
        // Solo la TV HLS pasada a segundo plano manda headers y tv=true; las radios llegan sin ninguno
        final Map<String, String> hdrs = readHeaders(call.getObject("headers"));
        final boolean tvHandoff = Boolean.TRUE.equals(call.getBoolean("tv", false));
        tvNativeBg = tvHandoff;
        if (tvHandoff) {
            Context c = getContext();
            if (c != null) TvPlaybackService.hide(c);   // queda una sola notificación: la de medios
        }

        withController(() -> {
            MediaMetadata.Builder md = new MediaMetadata.Builder()
                    .setTitle(title)
                    .setArtist(artist)
                    .setAlbumTitle(album)
                    .setIsPlayable(true);
            if (artwork != null) md.setArtworkData(artwork, MediaMetadata.PICTURE_TYPE_FRONT_COVER);

            currentItem = new MediaItem.Builder()
                    .setMediaId(id)
                    .setUri(url)
                    .setMediaMetadata(md.build())
                    .build();
            staticTitle = title;
            lastPushedTitle = title;
            lastState = "";
            lastMetaKey = "";

            HeaderStore.set(hdrs);   // vacío para las radios; con Referer/UA para la TV con sesión
            controller.setMediaItem(currentItem);
            controller.prepare();
            controller.play();
            call.resolve();
        });
    }

    @PluginMethod
    public void pause(PluginCall call) {
        withController(() -> {
            controller.pause();
            call.resolve();
        });
    }

    @PluginMethod
    public void stop(PluginCall call) {
        tvNativeBg = false;   // vuelve la notificación propia de la TV
        withController(() -> {
            HeaderStore.set(null);
            controller.stop();
            controller.clearMediaItems();
            currentItem = null;
            lastMetaKey = "";
            call.resolve();
        });
    }

    @PluginMethod
    public void setVolume(PluginCall call) {
        final Double v = call.getDouble("volume", 1.0);
        withController(() -> {
            controller.setVolume((float) Math.max(0.0, Math.min(1.0, v)));
            call.resolve();
        });
    }

    /**
     * Muestra/actualiza la notificación de medios de la TV (HLS o YouTube).
     * La reproduce el WebView; el servicio nativo solo refleja el canal y sus controles.
     * La llama js/tv-panel.js en cada cambio de estado.
     */
    @PluginMethod
    public void updateTvNotification(PluginCall call) {
        final String id = call.getString("id", "");
        final String name = call.getString("name", "");
        final String state = call.getString("state", "paused");
        final Context ctx = getContext();

        if (tvNativeBg) {   // el audio de la TV está en el motor nativo: sirve su notificación de medios
            call.resolve();
            return;
        }

        if (id == null || id.isEmpty() || name == null || name.isEmpty()
                || "idle".equals(state) || ctx == null) {
            if (ctx != null) TvPlaybackService.hide(ctx);
            call.resolve();
            return;
        }

        Intent data = new Intent();
        data.putExtra(TvPlaybackService.EXTRA_ID, id);
        data.putExtra(TvPlaybackService.EXTRA_NAME, name);
        data.putExtra(TvPlaybackService.EXTRA_GENRE, call.getString("genre", ""));
        data.putExtra(TvPlaybackService.EXTRA_FREQ, call.getString("freq", ""));
        data.putExtra(TvPlaybackService.EXTRA_ACCENT, call.getString("accent", ""));
        data.putExtra(TvPlaybackService.EXTRA_ICON, call.getString("icon", ""));
        data.putExtra(TvPlaybackService.EXTRA_YOUTUBE,
                Boolean.TRUE.equals(call.getBoolean("youtube", false)));
        data.putExtra(TvPlaybackService.EXTRA_STATE, state);
        TvPlaybackService.update(ctx, data);
        call.resolve();
    }

    /** La TV se cerró o cambió a radio: retira la notificación de medios. */
    @PluginMethod
    public void hideTvNotification(PluginCall call) {
        Context ctx = getContext();
        if (ctx != null) TvPlaybackService.hide(ctx);
        call.resolve();
    }

    /** Envía al JS un botón de la notificación de TV. Solo se aceptan acciones conocidas. */
    static void dispatchTvRemote(String action) {
        if (action == null) return;
        final String safe;
        switch (action) {
            case "play":
            case "pause":
            case "toggle":
            case "stop":
                safe = action;
                break;
            default:
                return;
        }
        NativeRadioPlugin p = instance;
        if (p == null) return;
        // La pantalla bloqueada es el caso donde YouTube no puede reanudar: se avisa a
        // la web para que los controles mantengan el estado pedido sin quedar en
        // "Conectando" (PowerManager es más confiable que Page Visibility al apagar).
        boolean screenOn = true;
        try {
            Context ctx = p.getContext();
            if (ctx != null) {
                PowerManager pm = (PowerManager) ctx.getSystemService(Context.POWER_SERVICE);
                if (pm != null) screenOn = pm.isInteractive();
            }
        } catch (Throwable ignored) {}
        p.evalJsAwake("window.dispatchEvent(new CustomEvent('tunerix:tv-remote',{detail:{action:'"
                + safe + "',screenOn:" + screenOn + ",foreground:" + foreground + "}}))");
    }

    /**
     * Actualiza título/artista/logo de la notificación sin cortar el audio
     * (se reemplaza el ítem actual por otro con la misma URL y distinta metadata).
     * artwork: data URI (data:image/...;base64,...), opcional — si llega, refresca el logo.
     */
    @PluginMethod
    public void updateMetadata(PluginCall call) {
        final String id = call.getString("id", "");
        final String title = call.getString("title", "");
        final String artist = call.getString("artist", "");
        final String album = call.getString("album");
        final byte[] artwork = decodeImage(call.getString("artwork", ""));
        withController(() -> {
            // Se parte del ítem que el reproductor tiene AHORA (en HLS en vivo trae la configuración "live"
            // ya actualizada): así ExoPlayer cambia solo la metadata en el lugar, sin recargar el stream.
            MediaItem live = controller.getCurrentMediaItem();
            MediaItem base = (live != null && live.localConfiguration != null && live.mediaId.equals(id))
                    ? live : currentItem;
            if (base == null || base.localConfiguration == null || !base.mediaId.equals(id) || controller.getMediaItemCount() == 0) {
                call.resolve();
                return;
            }
            // Mismo contenido que lo último aplicado: no hace falta reemplazar nada
            String key = id + "\u0001" + title + "\u0001" + artist + "\u0001" + (album == null ? "" : album)
                    + "\u0001" + (artwork == null ? 0 : Arrays.hashCode(artwork));
            if (key.equals(lastMetaKey)) {
                call.resolve();
                return;
            }
            lastMetaKey = key;
            MediaMetadata.Builder md = base.mediaMetadata.buildUpon()
                    .setTitle(title)
                    .setArtist(artist);
            if (album != null) md.setAlbumTitle(album);
            if (artwork != null) md.setArtworkData(artwork, MediaMetadata.PICTURE_TYPE_FRONT_COVER);
            currentItem = base.buildUpon().setMediaMetadata(md.build()).build();
            lastPushedTitle = title;
            controller.replaceMediaItem(0, currentItem);
            call.resolve();
        });
    }

    /** Estado actual, para que la web se resincronice al reabrir la app con la radio sonando. */
    @PluginMethod
    public void getState(PluginCall call) {
        withController(() -> {
            MediaItem item = controller.getCurrentMediaItem();
            if (currentItem == null && item != null && item.localConfiguration != null) {
                currentItem = item;   // app reabierta con el servicio vivo: se recupera para poder actualizar el título
                staticTitle = item.mediaMetadata.title != null ? item.mediaMetadata.title.toString() : "";
            }
            JSObject out = new JSObject();
            out.put("id", item != null ? item.mediaId : "");
            out.put("state", computeState());
            out.put("url", item != null && item.localConfiguration != null ? item.localConfiguration.uri.toString() : "");
            call.resolve(out);
        });
    }

    // ---------- eventos del reproductor hacia JS ----------

    private final Player.Listener playerListener = new Player.Listener() {
        @Override
        public void onPlaybackStateChanged(int playbackState) {
            emitState();
        }

        @Override
        public void onPlayWhenReadyChanged(boolean playWhenReady, int reason) {
            emitState();
        }

        @Override
        public void onPlayerError(PlaybackException error) {
            notifyError(error.getErrorCodeName(), error.errorCode);
        }

        @Override
        public void onMediaMetadataChanged(MediaMetadata metadata) {
            // El título del stream (ICY / ID3) pisa al título fijo de la radio
            CharSequence t = metadata.title;
            if (t == null) return;
            String title = t.toString().trim();
            if (title.isEmpty() || title.equals(staticTitle) || title.equals(lastPushedTitle)) return;
            JSObject o = new JSObject();
            o.put("title", title);
            notifyListeners("metadata", o);
        }
    };

    private String computeState() {
        if (controller == null || controller.getMediaItemCount() == 0) return "idle";
        boolean wantsToPlay = controller.getPlayWhenReady();
        switch (controller.getPlaybackState()) {
            case Player.STATE_BUFFERING:
                return wantsToPlay ? "loading" : "paused";
            case Player.STATE_READY:
                return wantsToPlay ? "playing" : "paused";
            default:
                return "idle";   // IDLE (antes de cargar o tras un error) o ENDED
        }
    }

    /**
     * Con la app en segundo plano o la pantalla apagada el WebView queda "oculto" y Chromium frena
     * sus temporizadores: el setInterval de nowplaying.js casi no corre y los datos de las APIs de las
     * radios no llegaban a la notificación. Mientras la radio suena, la APK despierta a la web cada 15 s
     * con una llamada directa (no depende de temporizadores). La web la ignora si está a la vista.
     */
    private final Runnable heartbeat = new Runnable() {
        @Override
        public void run() {
            if (controller == null || controller.getMediaItemCount() == 0 || !controller.getPlayWhenReady()) {
                heartbeatOn = false;
                return;
            }
            evalJs("window.tunerixNpTick&&window.tunerixNpTick()");
            main.postDelayed(this, HEARTBEAT_MS);
        }
    };

    private void startHeartbeat() {
        if (heartbeatOn) return;
        heartbeatOn = true;
        main.postDelayed(heartbeat, HEARTBEAT_MS);
    }

    private void emitState() {
        String s = computeState();
        if (s.equals(lastState)) return;
        lastState = s;
        if (s.equals("playing") || s.equals("loading")) startHeartbeat();
        JSObject o = new JSObject();
        o.put("state", s);
        notifyListeners("state", o);
    }

    private void notifyError(String message, int code) {
        JSObject o = new JSObject();
        o.put("message", message);
        o.put("code", code);
        notifyListeners("error", o);
    }

    // ---------- utilidades ----------

    /** Logo de la radio: llega como data URI (data:image/jpeg;base64,....) */
    private static byte[] decodeImage(String dataUri) {
        if (dataUri == null || dataUri.isEmpty()) return null;
        try {
            int comma = dataUri.indexOf(',');
            String b64 = comma >= 0 ? dataUri.substring(comma + 1) : dataUri;
            return Base64.decode(b64, Base64.DEFAULT);
        } catch (IllegalArgumentException e) {
            return null;
        }
    }

    // ================================================================
    // PANTALLA COMPLETA (TV)
    //
    // El botón de fullscreen del panel de TV gira la app a horizontal y
    // esconde la barra de sistema (inmersivo). El manifest declara
    // configChanges (orientation|screenSize|smallestScreenSize|screenLayout):
    // al rotar NO se recrea la actividad, el WebView y su reproducción
    // siguen intactos. Al salir vuelve a portrait con la barra.
    // El botón "atrás" del sistema también sale de pantalla completa:
    // (MainActivity lo consulta con isFsActive() y avisa a la web con el
    // evento tunerixFsExit, que tv-panel.js ya escucha).
    // ================================================================

    @PluginMethod
    public void setFullscreen(PluginCall call) {
        final boolean on = call.getBoolean("on", false);
        main.post(() -> {
            applyFullscreen(on);
            call.resolve();
        });
    }

    /**
     * PiP (ventana flotante de Android): la web lo marca mientras haya una TV sonando o
     * cargando (on) y con `playing` dice si está reproduciendo (el botón de la ventana
     * cambia entre ▶ y pausa). Con HOME, MainActivity consulta isPipWanted(): si hay TV
     * entra en la ventana flotante (el video sigue a la vista — cumple los términos de
     * YouTube); si no, HOME minimiza la app como siempre. La radio nunca activa PiP.
     */
    @PluginMethod
    public void setPip(PluginCall call) {
        final boolean on = call.getBoolean("on", false);
        final boolean playing = call.getBoolean("playing", false);
        final JSObject rect = call.getObject("rect");
        pipWanted = on;
        pipPlaying = playing;
        main.post(() -> {
            if (on) {
                if (rect != null) applyPipSourceRect(rect);
            } else {
                pipSourceRect = null;
            }
            // Se actualizan SIEMPRE los params: además del botón, llevan setAutoEnterEnabled
            // (Android 12+) para que HOME entre al PiP sin llamada explícita y sin corte.
            applyPipParams();
        });
        call.resolve();
    }

    /** Convierte el rectángulo del video que manda la web (píxeles físicos) al espacio
        de la ventana y lo guarda como sourceRectHint del PiP. */
    private void applyPipSourceRect(JSObject r) {
        WebView wv = getWebViewSafe();
        if (wv == null || wv.getWidth() <= 0 || wv.getHeight() <= 0) {
            pipSourceRect = null;
            return;
        }
        try {
            int left = (int) Math.round(r.optDouble("left", 0));
            int top = (int) Math.round(r.optDouble("top", 0));
            int width = (int) Math.round(r.optDouble("width", 0));
            int height = (int) Math.round(r.optDouble("height", 0));
            if (width <= 0 || height <= 0) {
                pipSourceRect = null;
                return;
            }
            Rect local = new Rect(left, top, left + width, top + height);
            Rect clip = new Rect(0, 0, wv.getWidth(), wv.getHeight());
            if (!local.intersect(clip)) {          // el video quedó fuera de la vista
                pipSourceRect = null;
                return;
            }
            // setSourceRectHint trabaja en coordenadas de VENTANA (no de pantalla).
            int[] loc = new int[2];
            wv.getLocationInWindow(loc);
            local.offset(loc[0], loc[1]);
            pipSourceRect = local;
        } catch (Throwable t) {
            pipSourceRect = null;
        }
    }

    /** Refresca los parámetros del PiP (botón, sourceRectHint y auto-entrada). */
    private void applyPipParams() {
        if (android.os.Build.VERSION.SDK_INT < 26) return;
        Activity a = getActivitySafe();
        if (a == null) return;
        try {
            boolean auto = pipWanted && !a.isInPictureInPictureMode();
            a.setPictureInPictureParams(buildPipParams(a, pipPlaying, auto));
        } catch (Throwable ignored) {}
    }

    /** Cambia la orientación y la visibilidad de la barra de sistema. */
    private void applyFullscreen(boolean on) {
        fsActive = on;
        Activity a = getActivitySafe();
        if (a == null) return;
        Window w = a.getWindow();
        // Sin la animación de giro del sistema: la web ya tapa el cambio con su telón,
        // y la animación nativa (captura girando) se sumaba y generaba el "salto".
        if (w != null) {
            WindowManager.LayoutParams lp = w.getAttributes();
            lp.rotationAnimation = WindowManager.LayoutParams.ROTATION_ANIMATION_JUMPCUT;
            w.setAttributes(lp);
        }
        a.setRequestedOrientation(on
                ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                : ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
        if (w != null && w.getDecorView() != null) {
            WindowInsetsControllerCompat ic = new WindowInsetsControllerCompat(w, w.getDecorView());
            // La app es borde a borde SIEMPRE (el SystemBars de Capacitor aplica
            // los insets). No se cambia a "fits system windows" al salir: eso
            // sumaba el alto de la barra dos veces y movía el contenido.
            WindowCompat.setDecorFitsSystemWindows(w, false);
            if (on) {
                ic.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                ic.hide(WindowInsetsCompat.Type.systemBars());
            } else {
                ic.show(WindowInsetsCompat.Type.systemBars());
            }
        }
        // Aviso a la web cuando la rotación REALMENTE terminó: se sondea la rotación del
        // display y se despacha "tunerixRotated" cuando quedó estable (o al tope, por si
        // algo se comparte). La web revela con su telón "se prende" recién con ese aviso:
        // nunca se ve la app a medio girar.
        main.postDelayed(() -> notifyWhenRotated(on, 0), 40);
    }

    /** Sondea la rotación del display y avisa a la web cuando ya está en el oriente pedido. */
    private void notifyWhenRotated(final boolean wantLandscape, final long elapsed) {
        final Activity a = getActivitySafe();
        if (a == null) return;
        final Display d = (android.os.Build.VERSION.SDK_INT >= 30)
                ? a.getDisplay()
                : (a.getWindowManager() != null ? a.getWindowManager().getDefaultDisplay() : null);
        boolean ok = false;
        if (d != null) {
            int rot = d.getRotation();
            ok = wantLandscape ? (rot == Surface.ROTATION_90 || rot == Surface.ROTATION_270)
                               : rot == Surface.ROTATION_0;
        }
        // 150 ms extra por las dudas de que el reacomodo siga afinando tras el giro
        if ((ok && elapsed >= 150) || elapsed >= 2000) {
            evalJs("window.dispatchEvent(new CustomEvent('tunerixRotated',{detail:{landscape:" + wantLandscape + "}}))");
            return;
        }
        main.postDelayed(() -> notifyWhenRotated(wantLandscape, elapsed + 60), 60);
    }

    private void exitFullscreenInternal() {
        if (!fsActive) return;
        applyFullscreen(false);
    }

    private Activity getActivitySafe() {
        try { return getBridge() != null ? getBridge().getActivity() : null; } catch (Throwable t) { return null; }
    }

    private WebView getWebViewSafe() {
        try { return getBridge() != null ? getBridge().getWebView() : null; } catch (Throwable t) { return null; }
    }

    private void evalJs(String js) {
        main.post(() -> {
            WebView wv = getWebViewSafe();
            if (wv != null) wv.evaluateJavascript(js, null);
        });
    }

    /** Como evalJs, pero despierta el WebView antes: los toques del botón de la ventana
        flotante tienen que responder al instante aunque el sistema haya dejado el motor
        web en pausa mientras la actividad estaba en PiP (síntoma: el botón recién
        reaccionaba al mover/redimensionar la ventana). */
    private void evalJsAwake(String js) {
        main.post(() -> {
            WebView wv = getWebViewSafe();
            if (wv == null) return;
            Activity a = getActivitySafe();
            boolean inPip = false;
            try { inPip = a != null && a.isInPictureInPictureMode(); } catch (Throwable ignored) {}
            // Los controles de la notificación de TV tienen que ejecutarse aunque la
            // pantalla esté bloqueada: en ese caso el WebView también está pausado.
            if (inPip || TvPlaybackService.isRunning()) {
                try {
                    wv.onResume();
                    wv.resumeTimers();
                } catch (Throwable ignored) {}
            }
            try { wv.evaluateJavascript(js, null); } catch (Throwable ignored) {}
        });
    }

    /** headers que manda la web (objeto JSON plano) → Map; null o vacío → Map vacío. */
    private static Map<String, String> readHeaders(JSObject o) {
        Map<String, String> out = new HashMap<>();
        if (o == null) return out;
        Iterator<String> it = o.keys();
        while (it.hasNext()) {
            String k = it.next();
            String v = o.optString(k, null);
            if (k != null && !k.isEmpty() && v != null) out.put(k, v);
        }
        return out;
    }

    // ---------- API estática para MainActivity ----------

    static boolean isFsActive() { return fsActive; }

    /**
     * La actividad dejó de estar a la vista (bg = true: onStop — pantalla bloqueada, ✕ de la ventana PiP,
     * app minimizada) o volvió (bg = false: onStart / onResume). Se despierta el WebView y se avisa a la web
     * con tunerix:app-bg: la TV HLS pasa su audio al motor nativo y YouTube queda en pausa (solo puede
     * reproducir con la ventana a la vista); al volver, retoman.
     */
    static void notifyBackground(boolean bg) {
        NativeRadioPlugin p = instance;
        if (p == null) return;
        p.main.post(() -> {
            WebView wv = p.getWebViewSafe();
            if (wv != null) {
                try {
                    wv.onResume();
                    wv.resumeTimers();
                } catch (Throwable ignored) {}
            }
            p.evalJs("window.dispatchEvent(new CustomEvent('tunerix:app-bg',{detail:{bg:" + bg + "}}))");
        });
    }

    static boolean isPipWanted() { return pipWanted; }

    /** Parámetros de la ventana flotante: 16:9 + el botón play/pausa según el estado de la TV. */
    static PictureInPictureParams pipParamsFor(Activity a) {
        return buildPipParams(a, pipPlaying, pipWanted);
    }

    /** Arma los parámetros de la ventana flotante (16:9, sourceRectHint y botón TOGGLE). */
    private static PictureInPictureParams buildPipParams(Context ctx, boolean playing, boolean autoEnter) {
        PictureInPictureParams.Builder b = new PictureInPictureParams.Builder()
                .setAspectRatio(new Rational(16, 9))
                .setSeamlessResizeEnabled(true);
        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.S) {
            // Android 12+: HOME entra solo, con la animación nativa (sin recrear el WebView
            // ni cortar el video). En versiones anteriores MainActivity entra explícitamente.
            b.setAutoEnterEnabled(autoEnter);
        }
        Rect src = pipSourceRect;
        if (src != null && !src.isEmpty()) {
            try { b.setSourceRectHint(new Rect(src)); } catch (Throwable ignored) {}
        }
        try {
            // Un único intent TOGGLE y un único requestCode: el PendingIntent siempre está
            // actualizado y el toque no depende de que el ícono haya quedado bien pintado.
            Intent it = new Intent(PIP_TOGGLE);
            it.setPackage(ctx.getPackageName());
            PendingIntent pi = PendingIntent.getBroadcast(ctx, 23, it,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            RemoteAction ra = new RemoteAction(
                    Icon.createWithResource(ctx, playing ? R.drawable.ic_pip_pause : R.drawable.ic_pip_play),
                    playing ? "Pausar" : "Reproducir", "Tunerix TV", pi);
            b.setActions(Collections.singletonList(ra));
        } catch (Throwable ignored) {
            // sin botón: la ventana sigue funcionando (la web tiene sus propios controles)
        }
        return b.build();
    }

    /** Mantiene el WebView vivo mientras la actividad está en PiP (Capacitor lo pausa en
        onPause; sin esto los timers de JS y el player se congelan). */
    static void resumeWebViewForPip() {
        NativeRadioPlugin p = instance;
        if (p == null) return;
        p.main.postDelayed(() -> {
            WebView wv = p.getWebViewSafe();
            if (wv == null) return;
            try {
                wv.onResume();
                wv.resumeTimers();
            } catch (Throwable ignored) {}
            // Si en estos 120 ms ya se expandió, NO reenviar "active:true": dejaría a la
            // web creyendo que sigue en PiP (y el telón podría quedar trabado).
            Activity a = p.getActivitySafe();
            boolean inPip = false;
            try { inPip = a != null && a.isInPictureInPictureMode(); } catch (Throwable ignored) {}
            if (!inPip) return;
            // Re-aviso del modo PiP (idempotente en la web) por si el WebView estaba
            // pausado cuando se despachó el primero, + segunda mano al motor por si la
            // pausa llegó durante el reacomodo.
            p.evalJs("window.dispatchEvent(new CustomEvent('tunerixPip',{detail:{active:true}}));"
                    + "window.dispatchEvent(new CustomEvent('tunerix:pip-resume'))");
        }, 120);
    }

    /** Igual que el anterior pero para una TV que sigue con notificación fuera del PiP
        (pantalla bloqueada o app minimizada). No fuerza play: solo mantiene vivos los
        timers y el WebView para que los controles remotos puedan reanudar YouTube. */
    static void resumeWebViewForTvBackground() {
        NativeRadioPlugin p = instance;
        if (p == null) return;
        p.main.postDelayed(() -> {
            WebView wv = p.getWebViewSafe();
            if (wv == null) return;
            try {
                wv.onResume();
                wv.resumeTimers();
            } catch (Throwable ignored) {}
        }, 120);
    }

    /** Al volver de la ventana flotante, por si el WebView quedó midiendo/escalando con los
        datos de la ventana chica (síntoma: la app "rompe los estilos"): se reanuda el
        WebView, el toque de textZoom obliga al motor web a recomponer TODO el contenido
        (un simple re-layout el sistema a veces lo ignora) + un pase de layout completo.
        Al terminar avisa a la web con tunerixPipReady: recién ahí se quita .tv-pip. */
    static void pipRelayout() {
        NativeRadioPlugin p = instance;
        if (p == null) return;
        p.main.postDelayed(() -> {
            WebView wv = p.getWebViewSafe();
            if (wv == null) { notifyPipLayoutReady(); return; }
            try {
                wv.onResume();
                wv.resumeTimers();
                wv.requestLayout();
                WebSettings st = wv.getSettings();
                int tz = st.getTextZoom();
                st.setTextZoom(tz + 1);              // obliga a recomponer el contenido entero
                wv.forceLayout();
                wv.invalidate();
                p.main.postDelayed(() -> {
                    try { st.setTextZoom(tz); } catch (Throwable ignored) {}
                    try { wv.requestLayout(); wv.invalidate(); } catch (Throwable ignored) {}
                    p.main.postDelayed(NativeRadioPlugin::notifyPipLayoutReady, 40);
                }, 100);
            } catch (Throwable ignored) {
                notifyPipLayoutReady();
            }
        }, 90);
    }

    /** Espera a que la actividad expandida le dé al WebView el ancho de la pantalla completa
        (hasta 1 s) y recién ahí reacomoda y avisa a la web. */
    static void pipExitLayoutReady(final Activity activity) {
        final NativeRadioPlugin p = instance;
        if (p == null || activity == null) return;
        p.main.post(() -> {
            final long deadline = SystemClock.uptimeMillis() + 1000;
            final Runnable[] poll = new Runnable[1];
            poll[0] = () -> {
                try {
                    if (activity.isFinishing() || activity.isDestroyed()) return;
                } catch (Throwable ignored) {}
                WebView wv = p.getWebViewSafe();
                int decorW = 0;
                try {
                    if (activity.getWindow() != null && activity.getWindow().getDecorView() != null) {
                        decorW = activity.getWindow().getDecorView().getWidth();
                    }
                } catch (Throwable ignored) {}
                boolean fullWidth = wv != null && decorW > 0 && wv.getWidth() > 0
                        && Math.abs(wv.getWidth() - decorW) <= 8;
                if (fullWidth || SystemClock.uptimeMillis() >= deadline) {
                    pipRelayout();
                } else {
                    p.main.postDelayed(poll[0], 50);
                }
            };
            p.main.postDelayed(poll[0], 60);
        });
    }

    /** La APK avisa que el WebView ya mide la pantalla completa y quedó reacomodado. */
    static void notifyPipLayoutReady() {
        NativeRadioPlugin p = instance;
        if (p == null) return;
        // Ya expandida: se re-arma setAutoEnterEnabled para que el próximo HOME vuelva
        // a entrar al PiP (mientras estuvo dentro quedó desactivado a propósito).
        p.applyPipParams();
        int width = 0, height = 0;
        WebView wv = p.getWebViewSafe();
        if (wv != null) {
            float d = wv.getResources().getDisplayMetrics().density;
            if (d <= 0) d = 1;
            width = Math.round(wv.getWidth() / d);
            height = Math.round(wv.getHeight() / d);
        }
        p.evalJs("window.dispatchEvent(new CustomEvent('tunerixPipReady',{detail:{width:" + width + ",height:" + height + "}}))");
    }

    /** Aviso a la web de que entró/salió de la ventana flotante (la web reacomoda su diseño).
        Antes de despachar el evento se reanuda el WebView: Capacitor lo pausa en onPause y
        en PiP la actividad sigue visible, así que sus timers y el video deben seguir vivos. */
    static void notifyPipChanged(boolean inPip) {
        NativeRadioPlugin p = instance;
        if (p == null) return;
        p.main.post(() -> {
            WebView wv = p.getWebViewSafe();
            if (wv != null) {
                try {
                    wv.onResume();
                    wv.resumeTimers();
                } catch (Throwable ignored) {}
            }
            p.evalJs("window.dispatchEvent(new CustomEvent('tunerixPip',{detail:{active:" + inPip + "}}))");
        });
    }

    /** El botón atrás mientras la app está en pantalla completa → sale de FS y avisa a la web. */
    static void exitFromBack(Activity a) {
        NativeRadioPlugin p = instance;
        if (p == null) {
            // sin plugin cargado no hay estado web: solo se restaura la orientación
            a.setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
            return;
        }
        p.main.post(() -> {
            // La web baja su telón primero y después pide salir (setFullscreen false):
            // así el giro nunca se ve. Si la web no responde, se sale igual a los 1,2 s.
            p.evalJs("window.dispatchEvent(new CustomEvent('tunerixFsExit',{detail:{via:'back'}}))");
            p.main.postDelayed(() -> { if (fsActive) p.applyFullscreen(false); }, 1200);
        });
    }
}
