package com.miradio.app;

import android.app.Notification;
import android.app.PendingIntent;
import android.content.Intent;
import android.os.Bundle;
import android.os.Process;

import androidx.annotation.Nullable;
import androidx.annotation.OptIn;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.DataSource;
import androidx.media3.datasource.DefaultDataSource;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.exoplayer.DefaultLoadControl;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.session.CommandButton;
import androidx.media3.session.DefaultMediaNotificationProvider;
import androidx.media3.session.MediaNotification;
import androidx.media3.session.MediaSession;
import androidx.media3.session.MediaSessionService;

import com.google.common.collect.ImmutableList;

import java.util.Map;

/**
 * Reproductor de radio nativo (ExoPlayer) que vive en un servicio en primer plano,
 * separado de la pantalla (WebView).
 *
 * - Mientras la app está abierta (suene o esté en pausa), la notificación de medios no se puede descartar.
 * - Al deslizar la app desde "recientes" se detiene la reproducción y se termina el proceso.
 * - Lee los títulos que mandan las radios dentro del stream (ICY / ID3) y los publica
 *   en la notificación y en la pantalla de bloqueo.
 */
@OptIn(markerClass = UnstableApi.class)
public class RadioPlaybackService extends MediaSessionService {

    private MediaSession mediaSession;

    @Override
    public void onCreate() {
        super.onCreate();

        // Streams de radio: aceptan redirecciones http<->https y algunos filtran clientes sin User-Agent
        DefaultHttpDataSource.Factory http = new DefaultHttpDataSource.Factory()
                .setAllowCrossProtocolRedirects(true)
                .setConnectTimeoutMs(15_000)
                .setReadTimeoutMs(15_000)
                .setUserAgent("Mozilla/5.0 (Linux; Android) Tunerix/1.0");

        // Headers por ítem (HeaderStore): la TV HLS con sesión (Referer propio, etc.) los manda desde la web en
        // cada play(). Se leen EN CADA createDataSource(), así cada ítem viaja con SUS headers. Con el buzón
        // vacío (todas las radios) este factory se comporta exactamente igual que el HTTP de arriba.
        DataSource.Factory httpWithHeaders = () -> {
            DefaultHttpDataSource ds = http.createDataSource();
            for (Map.Entry<String, String> e : HeaderStore.get().entrySet()) {
                ds.setRequestProperty(e.getKey(), e.getValue());
            }
            return ds;
        };

        // Arranque más rápido que el predeterminado (2,5 s): es una radio en vivo
        DefaultLoadControl loadControl = new DefaultLoadControl.Builder()
                .setBufferDurationsMs(15_000, 60_000, 1_500, 3_000)
                .build();

        ExoPlayer player = new ExoPlayer.Builder(this)
                .setMediaSourceFactory(new DefaultMediaSourceFactory(new DefaultDataSource.Factory(this, httpWithHeaders)))
                .setLoadControl(loadControl)
                .setAudioAttributes(new AudioAttributes.Builder()
                        .setUsage(C.USAGE_MEDIA)
                        .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
                        .build(), /* handleAudioFocus= */ true)
                .setHandleAudioBecomingNoisy(true)   // pausa al desconectar auriculares
                .setWakeMode(C.WAKE_MODE_NETWORK)    // mantiene CPU y WiFi con la pantalla apagada
                .build();

        // Tocar la notificación abre la app
        PendingIntent open = PendingIntent.getActivity(
                this, 0,
                new Intent(this, MainActivity.class),
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);

        mediaSession = new MediaSession.Builder(this, player)
                .setSessionActivity(open)
                .build();

        setMediaNotificationProvider(new OngoingWhilePlayingProvider(new DefaultMediaNotificationProvider.Builder(this).build()));
    }

    /**
     * Notificación de medios estándar de Media3, pero que NO se puede descartar deslizándola
     * ni con "Borrar todo" mientras la app esté abierta (queda "en curso", suene o no).
     * Se va sola cuando la app se cierra desde "recientes".
     */
    private static final class OngoingWhilePlayingProvider implements MediaNotification.Provider {
        private final MediaNotification.Provider base;

        OngoingWhilePlayingProvider(MediaNotification.Provider base) {
            this.base = base;
        }

        @Override
        public MediaNotification createNotification(
                MediaSession session,
                ImmutableList<CommandButton> mediaButtonPreferences,
                MediaNotification.ActionFactory actionFactory,
                Callback onNotificationChangedCallback) {
            // El proveedor base puede volver a publicar la notificación más tarde (ej. al cargar el logo)
            Callback wrapped = updated -> {
                markOngoing(session, updated);
                onNotificationChangedCallback.onNotificationChanged(updated);
            };
            MediaNotification n = base.createNotification(session, mediaButtonPreferences, actionFactory, wrapped);
            markOngoing(session, n);
            return n;
        }

        @Override
        public boolean handleCustomCommand(MediaSession session, String action, Bundle extras) {
            return base.handleCustomCommand(session, action, extras);
        }

        private static void markOngoing(MediaSession session, MediaNotification n) {
            // Fija mientras la app esté abierta, suene o esté en pausa: no se desliza ni se borra con
            // "Borrar todo". Al cerrar la app desde "recientes" onTaskRemoved termina el servicio y
            // la notificación desaparece sola.
            n.notification.flags |= Notification.FLAG_ONGOING_EVENT | Notification.FLAG_NO_CLEAR;
        }
    }

    @Nullable
    @Override
    public MediaSession onGetSession(MediaSession.ControllerInfo controllerInfo) {
        return mediaSession;
    }

    /**
     * El usuario deslizó la app desde "recientes": se detiene la reproducción,
     * se libera todo y se termina el proceso.
     */
    @Override
    public void onTaskRemoved(@Nullable Intent rootIntent) {
        releaseSession();
        stopForeground(STOP_FOREGROUND_REMOVE);
        stopSelf();
        Process.killProcess(Process.myPid());
    }

    private void releaseSession() {
        if (mediaSession != null) {
            mediaSession.getPlayer().release();
            mediaSession.release();
            mediaSession = null;
        }
    }

    @Override
    public void onDestroy() {
        releaseSession();
        super.onDestroy();
    }
}
