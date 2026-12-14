package com.surakshanet.police;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.media.AudioAttributes;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;
import androidx.core.app.NotificationCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "SurakshaDevice")
public class SurakshaDevicePlugin extends Plugin {
    private static final String SOS_CHANNEL_ID = "suraksha-sos-alarm";
    private static final int SOS_NOTIFICATION_ID = 112911;

    @PluginMethod
    public void isIgnoringBatteryOptimizations(PluginCall call) {
        boolean ignoring = true;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            PowerManager pm = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                ignoring = pm.isIgnoringBatteryOptimizations(getContext().getPackageName());
            }
        }
        JSObject ret = new JSObject();
        ret.put("ignoring", ignoring);
        call.resolve(ret);
    }

    @PluginMethod
    public void openBatteryOptimizationSettings(PluginCall call) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                Intent intent = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
                intent.setData(Uri.parse("package:" + getContext().getPackageName()));
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(intent);
                call.resolve();
                return;
            }
        } catch (Exception ignored) {
            // Fall through to general battery optimization settings
        }

        try {
            Intent fallback = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
            fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(fallback);
            call.resolve();
        } catch (Exception ex) {
            call.reject("Unable to open battery optimization settings: " + ex.getMessage());
        }
    }

    @PluginMethod
    public void showFullScreenSosAlert(PluginCall call) {
        String title = call.getString("title", "EMERGENCY SOS ALERT");
        String body = call.getString("body", "Citizen needs immediate police response.");
        String incidentId = call.getString("incidentId", "");

        Context ctx = getContext();
        String pkg = ctx.getPackageName();
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) {
            call.reject("NotificationManager unavailable");
            return;
        }

        int sirenResId = ctx.getResources().getIdentifier("siren", "raw", pkg);
        Uri soundUri = sirenResId != 0
            ? Uri.parse("android.resource://" + pkg + "/" + sirenResId)
            : null;

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel existing = nm.getNotificationChannel(SOS_CHANNEL_ID);
            if (existing == null) {
                NotificationChannel channel = new NotificationChannel(
                    SOS_CHANNEL_ID,
                    "Emergency SOS Alerts",
                    NotificationManager.IMPORTANCE_HIGH
                );
                channel.setDescription("High-priority siren alerts for nearby citizen SOS emergencies.");
                channel.enableLights(true);
                channel.setLightColor(0xFFE11D48);
                channel.enableVibration(true);
                channel.setVibrationPattern(new long[]{0, 500, 200, 500, 200, 800});
                channel.setLockscreenVisibility(NotificationCompat.VISIBILITY_PUBLIC);
                if (soundUri != null) {
                    AudioAttributes attrs = new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_ALARM)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .build();
                    channel.setSound(soundUri, attrs);
                }
                nm.createNotificationChannel(channel);
            }
        }

        Intent launchIntent = new Intent(ctx, MainActivity.class);
        launchIntent.setFlags(
            Intent.FLAG_ACTIVITY_NEW_TASK |
            Intent.FLAG_ACTIVITY_SINGLE_TOP |
            Intent.FLAG_ACTIVITY_CLEAR_TOP
        );
        launchIntent.putExtra("incidentId", incidentId);

        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            flags |= PendingIntent.FLAG_IMMUTABLE;
        }
        PendingIntent fullScreenPendingIntent = PendingIntent.getActivity(ctx, 112, launchIntent, flags);

        int smallIconId = ctx.getResources().getIdentifier("ic_stat_suraksha", "drawable", pkg);
        if (smallIconId == 0) {
            smallIconId = android.R.drawable.ic_dialog_alert;
        }

        NotificationCompat.Builder builder = new NotificationCompat.Builder(ctx, SOS_CHANNEL_ID)
            .setSmallIcon(smallIconId)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setAutoCancel(true)
            .setVibrate(new long[]{0, 500, 200, 500, 200, 800})
            .setContentIntent(fullScreenPendingIntent)
            .setFullScreenIntent(fullScreenPendingIntent, true);

        if (soundUri != null) {
            builder.setSound(soundUri);
        }

        nm.notify(SOS_NOTIFICATION_ID, builder.build());
        call.resolve();
    }

    @PluginMethod
    public void cancelSosAlertNotification(PluginCall call) {
        NotificationManager nm = (NotificationManager) getContext().getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) {
            nm.cancel(SOS_NOTIFICATION_ID);
        }
        call.resolve();
    }
}
