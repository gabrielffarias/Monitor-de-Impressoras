package app.monitor.impressoras;

import android.app.Application;
import android.app.NotificationChannel;
import android.app.NotificationManager;

/** Começa antes de tudo (inclusive quando chega notificação com o app fechado). */
public class Aplicativo extends Application {
    @Override
    public void onCreate() {
        super.onCreate();
        NotificationChannel canal = new NotificationChannel("alertas", "Alertas das impressoras", NotificationManager.IMPORTANCE_HIGH);
        canal.setDescription("Toner crítico, fila travada, peça acabando e impressora sem comunicação");
        getSystemService(NotificationManager.class).createNotificationChannel(canal);
        Push.iniciar(this);
    }
}
