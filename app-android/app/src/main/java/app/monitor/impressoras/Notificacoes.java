package app.monitor.impressoras;

import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Intent;

import androidx.annotation.NonNull;

import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;

/** Recebe os alertas do servidor. Com o app fechado o próprio Android mostra; aberto, mostramos aqui. */
public class Notificacoes extends FirebaseMessagingService {
    @Override
    public void onNewToken(@NonNull String token) {
        if (!Push.ativas(this)) return;
        Push.prefs(this).edit().putString("token_push", token).apply();
        new Thread(() -> Push.registrar(this, token)).start();
    }

    @Override
    public void onMessageReceived(@NonNull RemoteMessage msg) {
        if (!Push.ativas(this)) return;
        String titulo = msg.getNotification() != null ? msg.getNotification().getTitle() : msg.getData().get("titulo");
        String texto = msg.getNotification() != null ? msg.getNotification().getBody() : msg.getData().get("texto");
        if (titulo == null) return;
        Intent abrir = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent pi = PendingIntent.getActivity(this, 0, abrir, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        android.app.Notification n = new android.app.Notification.Builder(this, "alertas")
                .setSmallIcon(R.drawable.ic_notificacao)
                .setColor(0xFF2563EB)
                .setContentTitle(titulo)
                .setContentText(texto)
                .setStyle(new android.app.Notification.BigTextStyle().bigText(texto))
                .setAutoCancel(true)
                .setContentIntent(pi)
                .build();
        String tag = msg.getData().get("tag");
        getSystemService(NotificationManager.class).notify(tag != null ? tag : String.valueOf(System.currentTimeMillis()), 1, n);
    }
}
