package com.miradio.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Typeface;
import android.media.MediaMetadata;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.Build;
import android.os.IBinder;
import android.util.Log;

import androidx.core.content.ContextCompat;

/**
 * Notificación de medios de la TV.
 *
 * La TV de la app reproduce en el WebView (hls.js o el player embebido de YouTube).
 * Este servicio NO reproduce nada: mantiene una sesión de medios y una notificación
 * con el nombre del canal para que el reproductor aparezca en el panel de control y
 * en la pantalla de bloqueo. Los botones play/pausa/detener vuelven a la web como
 * evento `tunerix:tv-remote` (ver NativeRadioPlugin.dispatchTvRemote y player.js).
 *
 * Es una notificación de sesión de medios: en Android 13+ está exenta del permiso
 * POST_NOTIFICATIONS, igual que la notificación de la radio.
 */
public class TvPlaybackService extends Service {

    private static final String TAG = "TunerixTvNotif";

    public static final String ACTION_UPDATE = "com.miradio.app.tv.UPDATE";
    public static final String ACTION_HIDE = "com.miradio.app.tv.HIDE";
    public static final String ACTION_REMOTE = "com.miradio.app.tv.REMOTE";

    public static final String EXTRA_ID = "tv_id";
    public static final String EXTRA_NAME = "tv_name";
    public static final String EXTRA_GENRE = "tv_genre";
    public static final String EXTRA_FREQ = "tv_freq";
    public static final String EXTRA_ACCENT = "tv_accent";
    public static final String EXTRA_ICON = "tv_icon";
    public static final String EXTRA_YOUTUBE = "tv_youtube";
    public static final String EXTRA_STATE = "tv_state";
    public static final String EXTRA_REMOTE = "tv_remote";
    /** Extra del intent que abre la app desde el botón ▶ de la notificación (YouTube solo reproduce con la app a la vista). */
    public static final String EXTRA_RESUME_PLAY = "tunerix_tv_resume";

    private static final int NOTIFICATION_ID = 7302;
    private static final String CHANNEL_ID = Constants.CHANNEL_TV;

    private static volatile boolean running = false;
    // La actividad está viva (aunque esté en segundo plano o en PiP). Al cerrar la
    // ventana flotante / la app se apaga: una actualización tardía del WebView no debe
    // volver a crear una notificación huérfana en "Conectando...".
    private static volatile boolean appAlive = false;

    private MediaSession session;
    private Bitmap artwork;
    private String artworkKey = "";

    private String currentId = "";
    private String currentName = "";
    private String currentGenre = "";
    private String currentFreq = "";
    private String currentAccent = "#7c5cff";
    private String currentIcon = "";
    private boolean currentYoutube = false;
    private String currentState = "idle";

    public static boolean isRunning() {
        return running;
    }

    /** MainActivity avisa si sigue viva. Con la actividad cerrada no se aceptan updates. */
    public static void setAppAlive(boolean alive) {
        appAlive = alive;
    }

    /** La web pide mostrar o actualizar la notificación del canal. */
    public static void update(Context context, Intent data) {
        if (context == null || !appAlive) return;
        Intent intent = new Intent(context, TvPlaybackService.class);
        intent.setAction(ACTION_UPDATE);
        if (data != null) intent.putExtras(data);
        start(context, intent);
    }

    /** La web ya no tiene TV: se retira la notificación y se cierra el servicio. */
    public static void hide(Context context) {
        if (context == null) return;
        Intent intent = new Intent(context, TvPlaybackService.class);
        intent.setAction(ACTION_HIDE);
        try {
            // startService también sirve si el servicio estaba arrancando (carrera
            // entre un update y un cierre inmediato): el HIDE llega después del UPDATE.
            context.startService(intent);
        } catch (Throwable t) {
            try { context.stopService(new Intent(context, TvPlaybackService.class)); } catch (Throwable ignored) {}
        }
    }

    private static void start(Context context, Intent intent) {
        try {
            if (running) {
                context.startService(intent);
            } else {
                ContextCompat.startForegroundService(context, intent);
            }
        } catch (Throwable t) {
            // En segundo plano Android puede rechazar el arranque del servicio. Si ya
            // estaba corriendo, startService normalmente funciona; si no, no hay nada
            // que mostrar y la reproducción sigue sin notificación.
            try { context.startService(intent); } catch (Throwable ignored) {}
        }
    }

    @Override
    public void onCreate() {
        super.onCreate();
        createChannel();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null) return START_NOT_STICKY;
        String action = intent.getAction();

        if (ACTION_HIDE.equals(action)) {
            shutdown();
            return START_NOT_STICKY;
        }

        if (ACTION_REMOTE.equals(action)) {
            String remote = intent.getStringExtra(EXTRA_REMOTE);
            if (remote != null) NativeRadioPlugin.dispatchTvRemote(remote);
            // Detener es definitivo: se retira la notificación ya, sin esperar a que
            // la web termine de apagar el motor. Play/pausa dejan que la web confirme.
            if ("stop".equals(remote)) shutdown();
            return START_NOT_STICKY;
        }

        if (!ACTION_UPDATE.equals(action)) return START_NOT_STICKY;

        // Update que quedó encolado justo cuando se cerraba la actividad: se descarta.
        if (!appAlive) {
            shutdown();
            return START_NOT_STICKY;
        }

        currentId = safe(intent.getStringExtra(EXTRA_ID));
        currentName = safe(intent.getStringExtra(EXTRA_NAME));
        currentGenre = safe(intent.getStringExtra(EXTRA_GENRE));
        currentFreq = safe(intent.getStringExtra(EXTRA_FREQ));
        currentAccent = safe(intent.getStringExtra(EXTRA_ACCENT));
        currentIcon = safe(intent.getStringExtra(EXTRA_ICON));
        currentYoutube = intent.getBooleanExtra(EXTRA_YOUTUBE, false);
        currentState = normalizeState(intent.getStringExtra(EXTRA_STATE));

        if (currentId.isEmpty() || currentName.isEmpty() || "idle".equals(currentState)) {
            shutdown();
            return START_NOT_STICKY;
        }

        ensureSession();
        updateSession();
        Notification notification = buildNotification();

        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTIFICATION_ID, notification,
                        ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
            } else {
                startForeground(NOTIFICATION_ID, notification);
            }
            running = true;
        } catch (Throwable t) {
            Log.w(TAG, "No se pudo mostrar la notificación de TV", t);
            shutdown();
        }
        return START_NOT_STICKY;
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        // La TV no sigue en segundo plano: si el usuario cierra la app desde recientes,
        // también se retira la notificación (el manifest además usa stopWithTask).
        shutdown();
        super.onTaskRemoved(rootIntent);
    }

    @Override
    public void onDestroy() {
        running = false;
        releaseSession();
        try { stopForeground(STOP_FOREGROUND_REMOVE); } catch (Throwable ignored) {}
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void shutdown() {
        running = false;
        releaseSession();
        try { stopForeground(STOP_FOREGROUND_REMOVE); } catch (Throwable ignored) {}
        stopSelf();
    }

    private void releaseSession() {
        if (session == null) return;
        try { session.setActive(false); } catch (Throwable ignored) {}
        try { session.release(); } catch (Throwable ignored) {}
        session = null;
    }

    private void ensureSession() {
        if (session != null) return;
        session = new MediaSession(this, "TunerixTv");
        session.setFlags(MediaSession.FLAG_HANDLES_MEDIA_BUTTONS
                | MediaSession.FLAG_HANDLES_TRANSPORT_CONTROLS);
        session.setSessionActivity(openAppIntent());
        session.setCallback(new MediaSession.Callback() {
            @Override public void onPlay() {
                NativeRadioPlugin.dispatchTvRemote("play");
            }

            @Override public void onPause() {
                NativeRadioPlugin.dispatchTvRemote("pause");
            }

            @Override public void onStop() {
                NativeRadioPlugin.dispatchTvRemote("stop");
                stopSelf();
            }
        });
        session.setActive(true);
    }

    private void updateSession() {
        if (session == null) return;

        Bitmap art = buildArtwork();
        MediaMetadata.Builder metadata = new MediaMetadata.Builder()
                .putString(MediaMetadata.METADATA_KEY_MEDIA_ID, currentId)
                .putString(MediaMetadata.METADATA_KEY_TITLE, currentName)
                .putString(MediaMetadata.METADATA_KEY_ARTIST, statusText())
                .putString(MediaMetadata.METADATA_KEY_ALBUM, "Tunerix TV")
                .putLong(MediaMetadata.METADATA_KEY_DURATION, -1L);
        if (art != null) {
            metadata.putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, art);
            metadata.putBitmap(MediaMetadata.METADATA_KEY_ART, art);
        }
        try { session.setMetadata(metadata.build()); } catch (Throwable ignored) {}

        int playbackState = playbackState();
        PlaybackState.Builder playback = new PlaybackState.Builder()
                .setActions(PlaybackState.ACTION_PLAY
                        | PlaybackState.ACTION_PAUSE
                        | PlaybackState.ACTION_PLAY_PAUSE
                        | PlaybackState.ACTION_STOP)
                .setState(playbackState, PlaybackState.PLAYBACK_POSITION_UNKNOWN,
                        "playing".equals(currentState) ? 1.0f : 0.0f);
        if (playbackState == PlaybackState.STATE_ERROR) {
            playback.setErrorMessage("No se pudo reproducir " + currentName);
        }
        try { session.setPlaybackState(playback.build()); } catch (Throwable ignored) {}
    }

    private Notification buildNotification() {
        Bitmap art = buildArtwork();

        Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? new Notification.Builder(this, CHANNEL_ID)
                : new Notification.Builder(this);

        builder.setSmallIcon(R.drawable.ic_tv_notif)
                .setContentTitle(currentName)
                .setContentText(statusText())
                .setSubText("Tunerix TV")
                .setContentIntent(openAppIntent())
                .setDeleteIntent(remoteIntent("stop"))
                .setLargeIcon(art)
                .setVisibility(Notification.VISIBILITY_PUBLIC)
                .setCategory(Notification.CATEGORY_TRANSPORT)
                .setShowWhen(false)
                .setOnlyAlertOnce(true)
                .setOngoing(true)
                .setAutoCancel(false)
                .setColor(accentColor())
                .setStyle(new Notification.MediaStyle()
                        .setMediaSession(session != null ? session.getSessionToken() : null)
                        .setShowActionsInCompactView(0, 1));

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            builder.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE);
        }

        if ("playing".equals(currentState)) {
            builder.addAction(new Notification.Action.Builder(
                    android.graphics.drawable.Icon.createWithResource(this, R.drawable.ic_pip_pause),
                    "Pausar", remoteIntent("pause")).build());
        } else {
            builder.addAction(new Notification.Action.Builder(
                    android.graphics.drawable.Icon.createWithResource(this, R.drawable.ic_pip_play),
                    "Reproducir", currentYoutube ? resumeAppIntent() : remoteIntent("play")).build());
        }
        builder.addAction(new Notification.Action.Builder(
                android.graphics.drawable.Icon.createWithResource(this, R.drawable.ic_tv_stop),
                "Detener", remoteIntent("stop")).build());

        return builder.build();
    }

    private PendingIntent openAppIntent() {
        Intent open = new Intent(this, MainActivity.class);
        open.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return PendingIntent.getActivity(this, 31, open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    /**
     * ▶ de un canal de YouTube: el player embebido solo puede reproducir con la ventana de la app a la vista
     * (la API de YouTube no permite reproducir en segundo plano). Por eso el botón abre la app —desde la
     * pantalla bloqueada pide desbloquear primero— y MainActivity reanuda el canal ya a la vista.
     */
    private PendingIntent resumeAppIntent() {
        Intent open = new Intent(this, MainActivity.class);
        open.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        open.putExtra(EXTRA_RESUME_PLAY, true);
        return PendingIntent.getActivity(this, 35, open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private PendingIntent remoteIntent(String action) {
        Intent intent = new Intent(this, TvPlaybackService.class);
        intent.setAction(ACTION_REMOTE);
        intent.putExtra(EXTRA_REMOTE, action);
        int code = "play".equals(action) ? 32 : "pause".equals(action) ? 33 : 34;
        return PendingIntent.getService(this, code, intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private int playbackState() {
        switch (currentState) {
            case "playing": return PlaybackState.STATE_PLAYING;
            case "loading": return PlaybackState.STATE_BUFFERING;
            case "paused": return PlaybackState.STATE_PAUSED;
            case "error": return PlaybackState.STATE_ERROR;
            default: return PlaybackState.STATE_STOPPED;
        }
    }

    private String statusText() {
        String source = currentYoutube ? "YouTube en vivo" : "TV en vivo";
        switch (currentState) {
            case "loading":
                return currentYoutube ? "Conectando con YouTube…" : "Conectando…";
            case "paused":
                if (currentYoutube) return "En pausa · tocá ▶ para volver a la app";
                return "En pausa" + (currentGenre.isEmpty() ? "" : " · " + currentGenre);
            case "error":
                return "No se pudo reproducir";
            default:
                return source + (currentGenre.isEmpty() ? "" : " · " + currentGenre);
        }
    }

    private int accentColor() {
        try {
            return Color.parseColor(currentAccent);
        } catch (Throwable ignored) {
            return 0xFF7C5CFF;
        }
    }

    /**
     * Icono grande propio del canal: círculo con el color de la emisora y su emoji/inicial.
     * Se cachea: la notificación se actualiza muchas veces por segundo solo cuando cambia
     * el estado, pero no tiene sentido volver a dibujar el bitmap en cada actualización.
     */
    private Bitmap buildArtwork() {
        String key = currentId + "|" + currentName + "|" + currentIcon + "|" + currentAccent;
        if (artwork != null && key.equals(artworkKey)) return artwork;

        final int size = 512;
        Bitmap bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(bitmap);

        Paint background = new Paint(Paint.ANTI_ALIAS_FLAG);
        background.setColor(accentColor());
        canvas.drawCircle(size / 2f, size / 2f, size / 2f, background);

        Paint ring = new Paint(Paint.ANTI_ALIAS_FLAG);
        ring.setStyle(Paint.Style.STROKE);
        ring.setStrokeWidth(size * 0.024f);
        ring.setColor(0x33FFFFFF);
        canvas.drawCircle(size / 2f, size / 2f, size * 0.455f, ring);

        String glyph = currentIcon.trim();
        // Todos los canales usan el mismo emoji de TV en stations.json: para que el
        // icono distinga cada canal se usa su inicial, salvo que traiga otro emoji.
        if (glyph.isEmpty() || "📺".equals(glyph.replace("\uFE0F", ""))) {
            glyph = initial(currentName);
        }
        if (glyph.isEmpty()) glyph = "TV";

        Paint text = new Paint(Paint.ANTI_ALIAS_FLAG);
        text.setColor(Color.WHITE);
        text.setTextAlign(Paint.Align.CENTER);
        text.setTypeface(Typeface.create(Typeface.DEFAULT, Typeface.BOLD));
        int glyphCount = glyph.codePointCount(0, glyph.length());
        text.setTextSize(glyphCount > 1 ? size * 0.38f : size * 0.52f);
        Paint.FontMetrics metrics = text.getFontMetrics();
        float baseline = size / 2f - (metrics.ascent + metrics.descent) / 2f;
        canvas.drawText(glyph, size / 2f, baseline, text);

        artwork = bitmap;
        artworkKey = key;
        return artwork;
    }

    private static String initial(String name) {
        if (name.isEmpty()) return "";
        int codePoint = name.codePointAt(0);
        return new String(Character.toChars(codePoint)).toUpperCase();
    }

    private static String normalizeState(String state) {
        if (state == null) return "paused";
        switch (state) {
            case "loading":
            case "playing":
            case "paused":
            case "error":
            case "idle":
                return state;
            default:
                return "paused";
        }
    }

    private static String safe(String value) {
        return value == null ? "" : value;
    }

    private void createChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager =
                (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null || manager.getNotificationChannel(CHANNEL_ID) != null) return;
        NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID, "TV en vivo", NotificationManager.IMPORTANCE_LOW);
        channel.setDescription("Reproductor de los canales de TV de Tunerix");
        channel.setShowBadge(false);
        channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        manager.createNotificationChannel(channel);
    }
}
