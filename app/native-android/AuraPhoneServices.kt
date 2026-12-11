package `in`.phoenix.aura

import android.Manifest
import android.app.Notification
import android.content.ContentUris
import android.content.Context
import android.content.pm.PackageManager
import android.net.Uri
import android.os.BatteryManager
import android.os.Build
import android.provider.CalendarContract
import android.provider.ContactsContract
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import android.telecom.Call
import android.telecom.CallScreeningService
import androidx.annotation.RequiresApi
import androidx.core.content.ContextCompat
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.time.Duration
import java.time.LocalDateTime
import java.time.LocalTime
import java.time.ZoneId
import java.util.concurrent.TimeUnit

/**
 * Call filter. Android asks AURA about every incoming call (AURA must be chosen
 * as the "call screening app"). The decision uses the contact's tier and the
 * active mode's call policy:
 *   Block    -> rejected, always
 *   Critical -> always rings
 *   Inform   -> rings unless the mode allows Critical only
 *   Auto     -> rings only in modes that allow all calls
 * Silenced calls still go to the call log and missed-call notification.
 * AURA never sends an SMS (hard rule hard.no_sms).
 */
@RequiresApi(29)
class AuraCallScreener : CallScreeningService() {
    override fun onScreenCall(details: Call.Details) {
        val incoming = details.callDirection == Call.Details.DIRECTION_INCOMING
        val allow = CallResponse.Builder().build()
        if (!incoming || ControlStore.frozen(this)) { respondToCall(details, allow); return }

        val number = details.handle?.schemeSpecificPart ?: ""
        val tier = ControlStore.tierFor(this, number)
        val policy = ControlStore.callPolicy(this)
        val name = contactName(number) ?: ControlStore.contacts(this).optJSONObject(ControlStore.normalize(number))?.optString("name") ?: number.ifEmpty { "Unknown" }

        val outcome = when {
            tier == "block" -> "blocked"
            tier == "critical" -> "rang"
            policy == "all" -> "rang"
            policy == "critical-and-inform" && tier == "inform" -> "rang"
            else -> "silenced"
        }
        val response = when (outcome) {
            "blocked" -> CallResponse.Builder().setDisallowCall(true).setRejectCall(true).setSkipNotification(false).build()
            "silenced" -> CallResponse.Builder().setSilenceCall(true).build()
            else -> allow
        }
        respondToCall(details, response)
        ControlStore.logCall(this, number, name, tier, outcome)
    }

    private fun contactName(number: String): String? {
        if (number.isEmpty()) return null
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.READ_CONTACTS) != PackageManager.PERMISSION_GRANTED) return null
        val uri = Uri.withAppendedPath(ContactsContract.PhoneLookup.CONTENT_FILTER_URI, Uri.encode(number))
        return try {
            contentResolver.query(uri, arrayOf(ContactsContract.PhoneLookup.DISPLAY_NAME), null, null, null)?.use {
                if (it.moveToFirst()) it.getString(0) else null
            }
        } catch (e: Exception) { null }
    }
}

/**
 * Notification holding. In modes that batch or silence notifications, AURA
 * removes them from the shade and keeps a short copy (app, title, first 200
 * characters) on this phone for the digest. Calls, alarms, AURA's own
 * notifications and one-time codes are never held.
 */
class AuraNotificationListener : NotificationListenerService() {
    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        val n = sbn ?: return
        if (n.packageName == packageName || n.isOngoing) return
        if (ControlStore.frozen(this)) return
        val policy = ControlStore.notifPolicy(this)
        if (policy !in setOf("batched-hourly", "batched-until-end", "silenced")) return
        val note = n.notification
        if (note.flags and Notification.FLAG_GROUP_SUMMARY != 0) return
        if (note.category in setOf(Notification.CATEGORY_CALL, Notification.CATEGORY_ALARM, Notification.CATEGORY_REMINDER)) return
        if (n.packageName in ControlStore.NEVER_LOCK) return
        val extras = note.extras
        val title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString() ?: ""
        val text = (extras.getCharSequence(Notification.EXTRA_BIG_TEXT) ?: extras.getCharSequence(Notification.EXTRA_TEXT))?.toString() ?: ""
        if (Regex("(?i)\\b(otp|one.time|verification code|passcode)\\b").containsMatchIn("$title $text")) return

        // Critical contacts always get through (matched by name on the notification).
        val critical = ControlStore.contacts(this).let { all ->
            all.keys().asSequence().any { k ->
                val c = all.optJSONObject(k)
                c?.optString("tier") == "critical" && c.optString("name").isNotBlank() && title.contains(c.optString("name"), ignoreCase = true)
            }
        }
        if (critical) return

        cancelNotification(n.key)
        val app = UsageCalc.label(this, n.packageName)
        ControlStore.hold(
            this,
            JSONObject()
                .put("id", "n-${n.postTime}-${n.id}").put("app", app).put("pkg", n.packageName)
                .put("title", title.take(80)).put("text", text.take(200))
                .put("at", java.time.Instant.ofEpochMilli(n.postTime).atZone(ZoneId.systemDefault()).toOffsetDateTime().toString())
                .put("ts", n.postTime)
                .put("group", groupFor(n.packageName, note.category))
                .put("score", scoreFor(note.category, n.packageName)),
        )
    }

    private fun groupFor(pkg: String, category: String?): String = when {
        Regex("gm|mail|outlook|slack|teams|zoom|meet|calendar|docs|drive|linkedin", RegexOption.IGNORE_CASE).containsMatchIn(pkg) -> "work"
        category == Notification.CATEGORY_MESSAGE || Regex("whatsapp|telegram|messag|signal|sms", RegexOption.IGNORE_CASE).containsMatchIn(pkg) -> "friends"
        category == Notification.CATEGORY_SOCIAL || Regex("instagram|facebook|twitter|snapchat|youtube|reddit|sharechat|moj", RegexOption.IGNORE_CASE).containsMatchIn(pkg) -> "social"
        else -> "shown"
    }

    private fun scoreFor(category: String?, pkg: String): Int = when {
        category == Notification.CATEGORY_MESSAGE -> 75
        category == Notification.CATEGORY_EMAIL -> 65
        category == Notification.CATEGORY_EVENT -> 80
        category == Notification.CATEGORY_PROMO || category == Notification.CATEGORY_RECOMMENDATION -> 15
        category == Notification.CATEGORY_SOCIAL -> 30
        Regex("whatsapp|messag", RegexOption.IGNORE_CASE).containsMatchIn(pkg) -> 70
        else -> 50
    }
}

/** Reads the next calendar events (needs the Calendar permission). Titles stay on the phone. */
object CalendarReader {
    data class Event(val title: String, val begin: Long, val end: Long, val location: String)

    fun allowed(ctx: Context) =
        ContextCompat.checkSelfPermission(ctx, Manifest.permission.READ_CALENDAR) == PackageManager.PERMISSION_GRANTED

    fun upcoming(ctx: Context, hours: Long = 36, max: Int = 10): List<Event> {
        if (!allowed(ctx)) return emptyList()
        val now = System.currentTimeMillis()
        val b = CalendarContract.Instances.CONTENT_URI.buildUpon()
        ContentUris.appendId(b, now)
        ContentUris.appendId(b, now + hours * 3600_000L)
        val out = mutableListOf<Event>()
        try {
            ctx.contentResolver.query(
                b.build(),
                arrayOf(CalendarContract.Instances.TITLE, CalendarContract.Instances.BEGIN, CalendarContract.Instances.END,
                    CalendarContract.Instances.EVENT_LOCATION, CalendarContract.Instances.ALL_DAY),
                null, null, "${CalendarContract.Instances.BEGIN} ASC",
            )?.use { c ->
                while (c.moveToNext() && out.size < max) {
                    if (c.getInt(4) == 1) continue // all-day events are not "next up"
                    out.add(Event(c.getString(0) ?: "Event", c.getLong(1), c.getLong(2), c.getString(3) ?: ""))
                }
            }
        } catch (e: Exception) { /* calendar provider missing */ }
        return out
    }
}

/** The morning briefing, built on the phone from the calendar, held notifications and the mode. */
object Briefing {
    private val fmt = java.time.format.DateTimeFormatter.ofPattern("h:mm a")

    fun text(ctx: Context): String {
        val zone = ZoneId.systemDefault()
        val endOfDay = java.time.LocalDate.now(zone).plusDays(1).atStartOfDay(zone).toInstant().toEpochMilli()
        val today = CalendarReader.upcoming(ctx, 24).filter { it.begin < endOfDay }
        val held = ControlStore.held(ctx).length()
        val hour = LocalTime.now().hour
        val hello = when { hour < 12 -> "Good morning"; hour < 17 -> "Good afternoon"; else -> "Good evening" }
        val parts = mutableListOf("$hello.")
        when {
            !CalendarReader.allowed(ctx) -> parts.add("Allow Calendar in AURA to hear your plans.")
            today.isEmpty() -> parts.add("Your calendar is clear for the rest of today.")
            else -> {
                val first = today.first()
                val at = java.time.Instant.ofEpochMilli(first.begin).atZone(zone).format(fmt)
                parts.add("You have ${today.size} event${if (today.size == 1) "" else "s"} today. First: ${first.title} at $at${if (first.location.isNotBlank()) ", ${first.location}" else ""}.")
            }
        }
        if (held > 0) parts.add("AURA held $held notification${if (held == 1) "" else "s"} for you.")
        val mode = ControlStore.mode(ctx).optString("name", "Free")
        parts.add("Mode: $mode.")
        return parts.joinToString(" ")
    }
}

class BriefingWorker(ctx: Context, params: WorkerParameters) : Worker(ctx, params) {
    override fun doWork(): Result {
        if (!ControlStore.frozen(applicationContext)) ControlNotify.post(applicationContext, 4201, "Your AURA briefing", Briefing.text(applicationContext))
        return Result.success()
    }

    companion object {
        private const val WORK = "aura-briefing"

        /** Once a day at hour:minute (WorkManager may shift it by a few minutes to save battery). */
        fun schedule(ctx: Context, enabled: Boolean, hour: Int, minute: Int) {
            val wm = WorkManager.getInstance(ctx)
            if (!enabled) { wm.cancelUniqueWork(WORK); return }
            val now = LocalDateTime.now()
            var next = now.toLocalDate().atTime(hour.coerceIn(0, 23), minute.coerceIn(0, 59))
            if (!next.isAfter(now)) next = next.plusDays(1)
            val delay = Duration.between(now, next).toMinutes()
            wm.enqueueUniquePeriodicWork(
                WORK, ExistingPeriodicWorkPolicy.UPDATE,
                PeriodicWorkRequestBuilder<BriefingWorker>(24, TimeUnit.HOURS).setInitialDelay(delay, TimeUnit.MINUTES).build(),
            )
        }
    }
}

/**
 * Heartbeat to the AURA server (Mother-lite), about every 15 minutes.
 * Sends only: device id, app version, rules version, the mode, which AURA parts
 * are on, and battery level. Applies the server's answer (kill-switch state).
 */
class HeartbeatWorker(ctx: Context, params: WorkerParameters) : Worker(ctx, params) {
    override fun doWork(): Result {
        val ctx = applicationContext
        val p = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val server = p.getString("server", null) ?: return Result.success()
        val token = p.getString("token", null) ?: return Result.success()
        val device = p.getString("device_id", null) ?: return Result.success()
        val parts = JSONArray()
        if (ControlStore.accessibilityOn(ctx)) parts.put("focus")
        if (ControlStore.notificationAccessOn(ctx)) parts.put("notifications")
        if (ControlStore.dndAllowed(ctx)) parts.put("dnd")
        if (CalendarReader.allowed(ctx)) parts.put("calendar")
        val battery = (ctx.getSystemService(Context.BATTERY_SERVICE) as BatteryManager).getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY)
        val mode = ControlStore.mode(ctx).optString("id", "free").let { if (it in MODES) it else "none" }
        val body = JSONObject()
            .put("device_id", device)
            .put("app_version", p.getString("app_version", "1.0.0"))
            .put("rules_version", p.getInt("rules_version", 0))
            .put("idle", true)
            .put("status", JSONObject().put("errors", 0).put("active_parts", parts).put("mode", mode).apply {
                if (battery in 0..100) put("battery", battery)
            })
        return try {
            val conn = (URL("$server/v1/heartbeat").openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"; connectTimeout = 20_000; readTimeout = 60_000; doOutput = true
                setRequestProperty("Content-Type", "application/json")
                setRequestProperty("Authorization", "Bearer $token")
            }
            conn.outputStream.use { it.write(body.toString().toByteArray()) }
            val code = conn.responseCode
            if (code != 200) {
                p.edit().putString("last_error", "HTTP $code").putLong("last_try", System.currentTimeMillis()).apply()
                conn.disconnect()
                return if (code >= 500) Result.retry() else Result.success()
            }
            val reply = JSONObject(conn.inputStream.bufferedReader().use { it.readText() })
            conn.disconnect()
            ControlStore.setServerState(ctx, reply.optString("state", "trusted"), reply.optBoolean("wipe", false))
            p.edit()
                .putLong("last_ok", System.currentTimeMillis()).remove("last_error")
                .putBoolean("rules_changed", reply.optBoolean("rules_changed", false))
                .putInt("server_rules_version", reply.optInt("rules_version", 0))
                .apply()
            Result.success()
        } catch (e: Exception) {
            p.edit().putString("last_error", "offline").putLong("last_try", System.currentTimeMillis()).apply()
            Result.retry()
        }
    }

    companion object {
        const val PREFS = "aura_heartbeat"
        private const val WORK = "aura-heartbeat"
        private val MODES = setOf("drive", "office", "family", "sleep", "busy", "free")

        fun schedule(ctx: Context, on: Boolean) {
            val wm = WorkManager.getInstance(ctx)
            if (!on) { wm.cancelUniqueWork(WORK); return }
            wm.enqueueUniquePeriodicWork(
                WORK, ExistingPeriodicWorkPolicy.UPDATE,
                PeriodicWorkRequestBuilder<HeartbeatWorker>(15, TimeUnit.MINUTES).build(),
            )
        }
    }
}
