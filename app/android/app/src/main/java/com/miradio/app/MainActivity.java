package com.miradio.app;

import android.content.Intent;
import android.content.res.Configuration;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Display;
import android.view.View;
import android.view.WindowManager;

import androidx.activity.OnBackPressedCallback;
import androidx.core.view.WindowCompat;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    // Se tocó ▶ en la notificación de un canal de YouTube: la app se abrió y hay que reanudarlo ya a la vista
    private boolean tvResumePending = false;

    // Mismo fondo que el tema nativo y que el splash web (www/css/splash.css).
    private static final int SPLASH_BG = 0xFF0B0B12;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // Reproductor nativo (ExoPlayer en un servicio): hay que registrarlo ANTES de super.onCreate
        registerPlugin(NativeRadioPlugin.class);

        // Borde a borde SIN ocultar barras: el contenido se dibuja hasta los
        // bordes y el SystemBars de Capacitor aplica los insets (así los iconos
        // del sistema quedan siempre visibles y estables, nunca parpadean).
        // Se define antes de super.onCreate para que la ventana ya nazca con el
        // tamaño definitivo y no haya re-layout al pasar al splash web.
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            // Android 15+ aplica un velo gris sobre las barras transparentes si el
            // contraste está forzado. Se apaga para que se vea el fondo oscuro real.
            getWindow().setStatusBarContrastEnforced(false);
            getWindow().setNavigationBarContrastEnforced(false);
        }
        View decorView = getWindow().getDecorView();

        super.onCreate(savedInstanceState);

        // Capacitor cambia el tema dentro de super.onCreate: se reafirma el modo
        // borde a borde (mismos valores, sin re-layout visible).
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);

        // La ventana y la WebView arrancan pintadas del mismo oscuro que el tema
        // y que el splash web: no queda ningún frame blanco/gris entre ellos.
        decorView.setBackgroundColor(SPLASH_BG);
        if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().setBackgroundColor(SPLASH_BG);
        }

        // A partir de acá el WebView puede volver a mostrar la notificación de TV.
        TvPlaybackService.setAppAlive(true);
        readTvResumeIntent(getIntent());

        // Fuerza la mayor tasa de refresco del display (90/120 Hz): por defecto el
        // sistema puede clavar el WebView a 60 Hz y se ven tirones al animar.
        // Elige el modo con igual resolución pero mayor refresh rate.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            Display display = getWindowManager().getDefaultDisplay();
            Display.Mode best = display.getMode();
            for (Display.Mode mode : display.getSupportedModes()) {
                if (mode.getPhysicalWidth() == best.getPhysicalWidth()
                        && mode.getPhysicalHeight() == best.getPhysicalHeight()
                        && mode.getRefreshRate() > best.getRefreshRate()) {
                    best = mode;
                }
            }
            if (best.getRefreshRate() > display.getMode().getRefreshRate()) {
                WindowManager.LayoutParams lp = getWindow().getAttributes();
                lp.preferredDisplayModeId = best.getModeId();
                getWindow().setAttributes(lp);
            }
        }

        // Evita que el sistema pause o congele los hilos del WebView al bloquear
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        // Botón atrás: roba el evento SOLO mientras la app está en pantalla completa nativa
        // (ahí el atrás tiene que salir de pantalla completa). Fuera de ese modo deja pasar
        // el comportamiento normal de la app (se re-dispacha con esta callback apagada).
        OnBackPressedCallback fsBack = new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (NativeRadioPlugin.isFsActive()) {
                    NativeRadioPlugin.exitFromBack(MainActivity.this);
                    return;
                }
                // comportamiento por defecto de Capacitor: se re-d despacha con esta callback apagada
                setEnabled(false);
                getOnBackPressedDispatcher().onBackPressed();
                setEnabled(true);
            }
        };
        getOnBackPressedDispatcher().addCallback(this, fsBack);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        readTvResumeIntent(intent);
    }

    private void readTvResumeIntent(Intent intent) {
        if (intent != null && intent.getBooleanExtra(TvPlaybackService.EXTRA_RESUME_PLAY, false)) {
            intent.removeExtra(TvPlaybackService.EXTRA_RESUME_PLAY);
            tvResumePending = true;
        }
    }

    // ============ PICTURE-IN-PICTURE (ventana flotante) ============
    // js/tv-panel.js marca a la APK con NativeRadio.setPip mientras hay una TV
    // sonando o cargando. Al pulsar HOME: si hay TV, la app entra en la ventana
    // flotante (el video sigue a la vista — cumple los términos de YouTube);
    // sin TV (radio, menús…) HOME minimiza la app como siempre.

    @Override
    public void onUserLeaveHint() {
        super.onUserLeaveHint();
        if (!NativeRadioPlugin.isPipWanted() || Build.VERSION.SDK_INT < Build.VERSION_CODES.O
                || isInPictureInPictureMode()) return;
        // Android 12+: la entrada es automática (setAutoEnterEnabled en los parámetros):
        // el sistema anima desde el sourceRectHint del video y NO recrea/pausa el WebView.
        // En versiones anteriores se pide explícitamente acá.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) return;
        try {
            // Ventana 16:9 con botón de play/pausa. Si el equipo no soporta PiP
            // (o algo falla), queda el comportamiento normal: se minimiza.
            enterPictureInPictureMode(NativeRadioPlugin.pipParamsFor(this));
        } catch (Exception e) {
            // sin PiP en este equipo: la app se minimiza como siempre
        }
    }

    @Override
    public void onStart() {
        super.onStart();
        // La ventana volvió a estar a la vista (desbloqueo, app reabierta): la web retoma lo que corresponda.
        NativeRadioPlugin.notifyBackground(false);
    }

    @Override
    public void onResume() {
        super.onResume();
        NativeRadioPlugin.setForeground(true);
        NativeRadioPlugin.notifyBackground(false);
        if (tvResumePending) {
            tvResumePending = false;
            // ▶ de la notificación de YouTube: la app ya está a la vista, se reanuda el canal
            new Handler(Looper.getMainLooper()).postDelayed(
                    () -> NativeRadioPlugin.dispatchTvRemote("play"), 700);
        }
        // Al volver a la actividad se consulta el estado real del equipo: si ya se
        // desbloqueó, la web puede salir del modo simulado y reintentar el player real.
        NativeRadioPlugin.dispatchScreenFromSystem();
    }

    @Override
    public void onPause() {
        super.onPause();
        // En PiP (y con la pantalla bloqueada) la app no está en primer plano: los
        // controles de la notificación tienen que usar el estado simulado de YouTube.
        NativeRadioPlugin.setForeground(false);
        // Capacitor pausa el WebView en onPause; en PiP la actividad sigue visible y el
        // video tiene que seguir. Se reanuda el WebView apenas se confirma que es PiP.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            new Handler(Looper.getMainLooper()).postDelayed(() -> {
                if (isInPictureInPictureMode()) {
                    NativeRadioPlugin.resumeWebViewForPip();
                } else if (TvPlaybackService.isRunning()) {
                    // Pantalla bloqueada / app en segundo plano con una TV activa: se
                    // mantiene vivo el WebView para que los botones de la notificación
                    // puedan reanudar YouTube (si no, el iframe queda en buffering).
                    NativeRadioPlugin.resumeWebViewForTvBackground();
                }
            }, 180);
        }
    }

    @Override
    public void onStop() {
        super.onStop();
        if (isFinishing()) {
            // Cierre real de la app o de la ventana PiP: no debe quedar una notificación
            // de TV intentando conectar sin WebView.
            TvPlaybackService.setAppAlive(false);
            TvPlaybackService.hide(this);
        } else {
            // Ya no hay ventana a la vista: pantalla bloqueada, ✕ del PiP o app minimizada. La web decide:
            // la TV HLS sigue con audio nativo y YouTube queda en pausa (no puede reproducir en segundo plano).
            // Ojo: al cerrar el PiP, onPictureInPictureModeChanged(false) puede haber puesto foreground = true.
            NativeRadioPlugin.setForeground(false);
            NativeRadioPlugin.notifyBackground(true);
        }
    }

    @Override
    public void onDestroy() {
        TvPlaybackService.setAppAlive(false);
        TvPlaybackService.hide(this);
        super.onDestroy();
    }

    @Override
    public void onPictureInPictureModeChanged(boolean isInPipMode, Configuration newConfig) {
        super.onPictureInPictureModeChanged(isInPipMode, newConfig);
        // Aviso a la web: entra (esconde todo menos el video, css .tv-pip) y
        // sale (expandió la ventana → la app vuelve a su estado anterior).
        NativeRadioPlugin.notifyPipChanged(isInPipMode);
        NativeRadioPlugin.setForeground(!isInPipMode);
        if (isInPipMode) {
            // El WebView no se congela: la ventana flotante sigue reproduciendo.
            NativeRadioPlugin.resumeWebViewForPip();
        } else {
            // Al expandir, el WebView tarda unos ms en medir la pantalla completa: se espera
            // ese tamaño, se reacomoda y recién ahí se avisa tunerixPipReady (la web mantiene
            // el video a pantalla completa bajo el telón hasta ese aviso → sin flash).
            NativeRadioPlugin.pipExitLayoutReady(this);
        }
    }
}
