package `in`.phoenix.aura

import android.app.AppOpsManager
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.app.usage.UsageEvents
import android.app.usage.UsageStatsManager
import android.content.Context
import android.content.Intent
import android.provider.AlarmClock
import android.provider.CalendarContract
import android.provider.Settings
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import android.util.Base64
import androidx.activity.result.ActivityResult
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.PermissionController
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.ExerciseSessionRecord
import androidx.health.connect.client.records.BloodPressureRecord
import androidx.health.connect.client.records.HeartRateRecord
import androidx.health.connect.client.records.SleepSessionRecord
import androidx.health.connect.client.records.StepsRecord
import androidx.health.connect.client.request.AggregateRequest
import androidx.health.connect.client.request.ReadRecordsRequest
import androidx.health.connect.client.time.TimeRangeFilter
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import com.getcapacitor.PermissionState
import android.Manifest
import android.os.Build
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import java.security.KeyStore
import java.time.LocalDate
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import java.time.ZoneId

/**
 * AURA's bridge to Android. Everything here runs on the phone; data is returned
 * to the app, which stores it encrypted. Method names must match
 * app/src/native/bridge.ts.
 */
@CapacitorPlugin(
    name = "AuraNative",
    permissions = [
        Permission(alias = "activity", strings = [Manifest.permission.ACTIVITY_RECOGNITION]),
        Permission(alias = "calendar", strings = [Manifest.permission.READ_CALENDAR]),
        Permission(alias = "contacts", strings = [Manifest.permission.READ_CONTACTS]),
        Permission(alias = "microphone", strings = [Manifest.permission.RECORD_AUDIO]),
        Permission(alias = "postNotifications", strings = ["android.permission.POST_NOTIFICATIONS"]),
    ]
)
class AuraNativePlugin : Plugin() {

    private val scope = CoroutineScope(Dispatchers.IO)
    private val zone: ZoneId get() = ZoneId.systemDefault()

    // ---------------------------------------------------------------- screen time

    private fun usageAllowed(): Boolean {
        val ops = context.getSystemService(Context.APP_OPS_SERVICE) as AppOpsManager
        return ops.checkOpNoThrow(
            AppOpsManager.OPSTR_GET_USAGE_STATS,
            android.os.Process.myUid(),
            context.packageName
        ) == AppOpsManager.MODE_ALLOWED
    }

    @PluginMethod
    fun hasUsageAccess(call: PluginCall) {
        call.resolve(JSObject().put("granted", usageAllowed()))
    }

    @PluginMethod
    fun openUsageAccessSettings(call: PluginCall) {
        val i = Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        context.startActivity(i)
        call.resolve()
    }

    /** Milliseconds any app was in the foreground between start and end (exact, from usage events). */
    private fun foregroundMillis(usm: UsageStatsManager, start: Long, end: Long): Long {
        val events = usm.queryEvents(start, end)
        val ev = UsageEvents.Event()
        val resumedAt = HashMap<String, Long>()
        var total = 0L
        while (events.hasNextEvent()) {
            events.getNextEvent(ev)
            val pkg = ev.packageName ?: continue
            when (ev.eventType) {
                UsageEvents.Event.ACTIVITY_RESUMED -> resumedAt[pkg] = ev.timeStamp
                UsageEvents.Event.ACTIVITY_PAUSED, UsageEvents.Event.ACTIVITY_STOPPED -> {
                    val t = resumedAt.remove(pkg)
                    if (t != null && ev.timeStamp > t) total += ev.timeStamp - t
                }
            }
        }
        // An app still open at the end of the window counts up to the end.
        for (t in resumedAt.values) if (end > t) total += end - t
        return total
    }

    /**
     * { days: [{ date, screenMinutes, lateScreenMin }] } for the last N days.
     * screenMinutes: whole day. lateScreenMin: 23:00 the evening before until 04:00 that morning.
     */
    @PluginMethod
    fun getUsageStats(call: PluginCall) {
        if (!usageAllowed()) { call.reject("usage access not granted"); return }
        val n = (call.getInt("days") ?: 7).coerceIn(1, 30)
        scope.launch {
            try {
                val usm = context.getSystemService(Context.USAGE_STATS_SERVICE) as UsageStatsManager
                val today = LocalDate.now(zone)
                val out = JSArray()
                for (back in n - 1 downTo 0) {
                    val d = today.minusDays(back.toLong())
                    val dayStart = d.atStartOfDay(zone).toInstant().toEpochMilli()
                    val dayEnd = minOf(d.plusDays(1).atStartOfDay(zone).toInstant().toEpochMilli(), System.currentTimeMillis())
                    val lateStart = d.minusDays(1).atTime(23, 0).atZone(zone).toInstant().toEpochMilli()
                    val lateEnd = d.atTime(4, 0).atZone(zone).toInstant().toEpochMilli()
                    val screen = foregroundMillis(usm, dayStart, dayEnd) / 60000
                    val late = foregroundMillis(usm, lateStart, minOf(lateEnd, System.currentTimeMillis())) / 60000
                    out.put(
                        JSObject().put("date", d.toString())
                            .put("screenMinutes", screen)
                            .put("lateScreenMin", late)
                    )
                }
                call.resolve(JSObject().put("days", out))
            } catch (e: Exception) {
                call.reject("could not read usage stats")
            }
        }
    }

    // ------------------------------------------------------- phone's own sensors

    private fun activityAllowed(): Boolean =
        Build.VERSION.SDK_INT < 29 || getPermissionState("activity") == PermissionState.GRANTED

    /** { stepSensor, stepsAllowed, usageAllowed } */
    @PluginMethod
    fun phoneSensorStatus(call: PluginCall) {
        call.resolve(
            JSObject().put("stepSensor", StepStore.hasSensor(context))
                .put("stepsAllowed", activityAllowed())
                .put("usageAllowed", usageAllowed())
        )
    }

    @PluginMethod
    fun requestStepPermission(call: PluginCall) {
        if (activityAllowed()) { startSteps(); call.resolve(JSObject().put("granted", true)); return }
        requestPermissionForAlias("activity", call, "stepPermResult")
    }

    @PermissionCallback
    private fun stepPermResult(call: PluginCall) {
        val ok = activityAllowed()
        if (ok) startSteps()
        call.resolve(JSObject().put("granted", ok))
    }

    private fun startSteps() {
        StepWorker.schedule(context)
        scope.launch { try { StepStore.sample(context) } catch (e: Exception) {} }
    }

    @PluginMethod
    fun setPhoneStepsEnabled(call: PluginCall) {
        if (call.getBoolean("enabled", false) == true && activityAllowed()) startSteps()
        else StepWorker.cancel(context)
        call.resolve()
    }

    /**
     * { days: [{ date, steps?, sleepMinutes?, sleepStart?, sleepEnd? }] }
     * Steps come from the phone's step counter (only from the day it was turned on);
     * sleep is estimated from screen-off time (needs usage access).
     */
    @PluginMethod
    fun getPhoneData(call: PluginCall) {
        val n = (call.getInt("days") ?: 7).coerceIn(1, 30)
        scope.launch {
            try {
                val readSteps = call.getBoolean("steps", false) == true
                val readSleep = call.getBoolean("sleep", false) == true
                if (readSteps && activityAllowed()) { StepWorker.schedule(context); StepStore.sample(context) }
                val today = LocalDate.now(zone)
                val out = JSArray()
                for (back in n - 1 downTo 0) {
                    val d = today.minusDays(back.toLong())
                    val o = JSObject().put("date", d.toString())
                    if (readSteps) StepStore.steps(context, d.toString())?.let { o.put("steps", it) }
                    if (readSleep && usageAllowed()) SleepEstimate.forDate(context, d, zone)?.let {
                        o.put("sleepMinutes", it.minutes).put("sleepStart", it.start).put("sleepEnd", it.end)
                    }
                    out.put(o)
                }
                call.resolve(JSObject().put("days", out))
            } catch (e: Exception) {
                call.reject("could not read phone data")
            }
        }
    }

    // ------------------------------------------------------------- Health Connect

    private fun healthPermissions(fields: Set<String>): Set<String> = buildSet {
        if ("steps" in fields) add(HealthPermission.getReadPermission(StepsRecord::class))
        if ("sleep" in fields) add(HealthPermission.getReadPermission(SleepSessionRecord::class))
        if ("heartRate" in fields) add(HealthPermission.getReadPermission(HeartRateRecord::class))
        if ("bloodPressure" in fields) add(HealthPermission.getReadPermission(BloodPressureRecord::class))
        if ("exercise" in fields) add(HealthPermission.getReadPermission(ExerciseSessionRecord::class))
    }

    private fun requestedHealthFields(call: PluginCall): Set<String> {
        val fields = call.getArray("fields") ?: return emptySet()
        return (0 until fields.length()).mapNotNull { fields.optString(it, null) }.toSet()
    }

    private fun healthClient(): HealthConnectClient? =
        if (HealthConnectClient.getSdkStatus(context) == HealthConnectClient.SDK_AVAILABLE)
            HealthConnectClient.getOrCreate(context) else null

    /** { status: "available" | "needs-update" | "unavailable", granted: boolean } */
    @PluginMethod
    fun healthStatus(call: PluginCall) {
        val requested = healthPermissions(requestedHealthFields(call))
        val status = when (HealthConnectClient.getSdkStatus(context)) {
            HealthConnectClient.SDK_AVAILABLE -> "available"
            HealthConnectClient.SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED -> "needs-update"
            else -> "unavailable"
        }
        val client = healthClient()
        if (client == null) {
            call.resolve(JSObject().put("status", status).put("granted", false))
            return
        }
        scope.launch {
            val granted = try {
                client.permissionController.getGrantedPermissions().containsAll(requested)
            } catch (e: Exception) { false }
            call.resolve(JSObject().put("status", status).put("granted", granted))
        }
    }

    @PluginMethod
    fun requestHealthPermissions(call: PluginCall) {
        if (healthClient() == null) { call.reject("Health Connect is not available"); return }
        val requested = healthPermissions(requestedHealthFields(call))
        if (requested.isEmpty()) { call.resolve(JSObject().put("granted", false)); return }
        val intent = PermissionController.createRequestPermissionResultContract()
            .createIntent(context, requested)
        startActivityForResult(call, intent, "healthPermissionResult")
    }

    @ActivityCallback
    private fun healthPermissionResult(call: PluginCall?, result: ActivityResult) {
        if (call == null) return
        val client = healthClient()
        if (client == null) { call.resolve(JSObject().put("granted", false)); return }
        val requested = healthPermissions(requestedHealthFields(call))
        scope.launch {
            val granted = try {
                client.permissionController.getGrantedPermissions().containsAll(requested)
            } catch (e: Exception) { false }
            call.resolve(JSObject().put("granted", granted))
        }
    }

    /** Opens the Health Connect app (or the Play Store page if it must be installed or updated). */
    @PluginMethod
    fun openHealthConnect(call: PluginCall) {
        val action = if (android.os.Build.VERSION.SDK_INT >= 34)
            "android.health.connect.action.HEALTH_HOME_SETTINGS" else HealthConnectClient.ACTION_HEALTH_CONNECT_SETTINGS
        try {
            context.startActivity(Intent(action).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (e: Exception) {
            val store = Intent(
                Intent.ACTION_VIEW,
                android.net.Uri.parse("market://details?id=com.google.android.apps.healthdata")
            ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            try { context.startActivity(store) } catch (_: Exception) { call.reject("could not open Health Connect"); return }
        }
        call.resolve()
    }

    /**
     * { days: [{ date, steps?, sleepMinutes?, avgHeartRate?, exerciseMinutes?,
     *            origins: { steps: [pkg], sleep: [pkg], heartRate: [pkg], exercise: [pkg] } }] }
     * Health Connect removes double counting between apps for us (aggregate).
     * Sleep for a date is the night that ENDS on that date (18:00 the evening before until 12:00).
     */
    @PluginMethod
    fun getHealthData(call: PluginCall) {
        val client = healthClient()
        if (client == null) { call.reject("Health Connect is not available"); return }
        val requested = requestedHealthFields(call)
        val required = healthPermissions(requested)
        val n = (call.getInt("days") ?: 7).coerceIn(1, 30)
        scope.launch {
            try {
                if (!client.permissionController.getGrantedPermissions().containsAll(required)) {
                    call.reject("health permissions not granted"); return@launch
                }
                val today = LocalDate.now(zone)
                val out = JSArray()
                for (back in n - 1 downTo 0) {
                    val d = today.minusDays(back.toLong())
                    val dayStart = d.atStartOfDay(zone).toInstant()
                    val dayEnd = d.plusDays(1).atStartOfDay(zone).toInstant()
                    val sleepStart = d.minusDays(1).atTime(18, 0).atZone(zone).toInstant()
                    val sleepEnd = d.atTime(12, 0).atZone(zone).toInstant()

                    val obj = JSObject().put("date", d.toString())
                    val origins = JSObject()

                    if ("steps" in requested) {
                        val steps = client.aggregate(
                            AggregateRequest(setOf(StepsRecord.COUNT_TOTAL), TimeRangeFilter.between(dayStart, dayEnd))
                        )
                        steps[StepsRecord.COUNT_TOTAL]?.let { obj.put("steps", it) }
                        origins.put("steps", JSArray(steps.dataOrigins.map { it.packageName }))
                    }

                    if ("sleep" in requested) {
                        val sleep = client.aggregate(
                            AggregateRequest(setOf(SleepSessionRecord.SLEEP_DURATION_TOTAL), TimeRangeFilter.between(sleepStart, sleepEnd))
                        )
                        sleep[SleepSessionRecord.SLEEP_DURATION_TOTAL]?.let { obj.put("sleepMinutes", it.toMinutes()) }
                        origins.put("sleep", JSArray(sleep.dataOrigins.map { it.packageName }))
                    }

                    if ("heartRate" in requested) {
                        val hr = client.aggregate(
                            AggregateRequest(setOf(HeartRateRecord.BPM_AVG), TimeRangeFilter.between(dayStart, dayEnd))
                        )
                        hr[HeartRateRecord.BPM_AVG]?.let { obj.put("avgHeartRate", it) }
                        origins.put("heartRate", JSArray(hr.dataOrigins.map { it.packageName }))
                    }

                    if ("bloodPressure" in requested) {
                        val bp = client.readRecords(
                            ReadRecordsRequest(
                                recordType = BloodPressureRecord::class,
                                timeRangeFilter = TimeRangeFilter.between(dayStart, dayEnd),
                            )
                        ).records
                        if (bp.isNotEmpty()) {
                            obj.put("avgBloodPressureSystolic", bp.map { it.systolic.inMillimetersOfMercury }.average())
                            obj.put("avgBloodPressureDiastolic", bp.map { it.diastolic.inMillimetersOfMercury }.average())
                        }
                    }

                    if ("exercise" in requested) {
                        val ex = client.aggregate(
                            AggregateRequest(setOf(ExerciseSessionRecord.EXERCISE_DURATION_TOTAL), TimeRangeFilter.between(dayStart, dayEnd))
                        )
                        ex[ExerciseSessionRecord.EXERCISE_DURATION_TOTAL]?.let { obj.put("exerciseMinutes", it.toMinutes()) }
                        origins.put("exercise", JSArray(ex.dataOrigins.map { it.packageName }))
                    }

                    obj.put("origins", origins)
                    out.put(obj)
                }
                call.resolve(JSObject().put("days", out))
            } catch (e: Exception) {
                call.reject("could not read Health Connect")
            }
        }
    }

    // ------------------------------------------------------------- per-app usage

    private fun iconB64(pkg: String): String? = try {
        val d = context.packageManager.getApplicationIcon(pkg)
        val size = 72
        val bmp = android.graphics.Bitmap.createBitmap(size, size, android.graphics.Bitmap.Config.ARGB_8888)
        val c = android.graphics.Canvas(bmp)
        d.setBounds(0, 0, size, size)
        d.draw(c)
        val out = java.io.ByteArrayOutputStream()
        bmp.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, out)
        "data:image/png;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
    } catch (e: Exception) { null }

    /** { apps: [{ pkg, label, minutes, opens, icon? }], unlocks } for today, most used first. */
    @PluginMethod
    fun getAppUsage(call: PluginCall) {
        if (!usageAllowed()) { call.reject("usage access not granted"); return }
        scope.launch {
            try {
                val t = UsageCalc.today(context)
                val arr = JSArray()
                t.minutes.entries.sortedByDescending { it.value }.take(30).forEach { (pkg, min) ->
                    val o = JSObject().put("pkg", pkg).put("label", UsageCalc.label(context, pkg))
                        .put("minutes", min).put("opens", t.opens[pkg] ?: 0)
                    iconB64(pkg)?.let { o.put("icon", it) }
                    arr.put(o)
                }
                call.resolve(JSObject().put("apps", arr).put("unlocks", t.unlocks))
            } catch (e: Exception) {
                call.reject("could not read app usage")
            }
        }
    }

    /** Saves daily app limits and starts (or stops) the background checker. { limits: [{ pkg, label, minutes }] } */
    @PluginMethod
    fun setAppLimits(call: PluginCall) {
        val limits = call.getArray("limits") ?: JSArray()
        context.getSharedPreferences(AppLimitWorker.PREFS, Context.MODE_PRIVATE).edit()
            .putString("limits", limits.toString()).apply()
        AppLimitWorker.schedule(context, limits.length() > 0)
        if (limits.length() == 0) androidx.core.app.NotificationManagerCompat.from(context).cancelAll()
        call.resolve()
    }

    // ------------------------------------------------------------ home-screen widget

    @PluginMethod
    fun updateWidget(call: PluginCall) {
        val e = context.getSharedPreferences(AuraWidgetProvider.PREFS, Context.MODE_PRIVATE).edit()
        e.putBoolean("enabled", true)
        e.putInt("score", call.getInt("score") ?: -1)
        for (k in listOf("mood", "color", "sleep", "steps", "screen", "updated")) {
            e.putString(k, call.getString(k) ?: "–")
        }
        e.putBoolean("demo", call.getBoolean("demo") ?: false)
        e.apply()
        AuraWidgetProvider.refreshAll(context)
        call.resolve()
    }

    // ------------------------------------------------------------- reminders

    /** Replaces all daily reminders. items: [{ id, title, body, hour, minute, rid, action }] */
    @PluginMethod
    fun scheduleNativeReminders(call: PluginCall) {
        try {
            val items = Reminders.parse(call.getArray("items") ?: JSArray())
            val exact = Reminders.replaceAll(context, items)
            call.resolve(JSObject().put("ok", true).put("count", items.size).put("exact", exact))
        } catch (e: Exception) {
            call.reject("could not schedule reminders")
        }
    }

    /** Shows one reminder in a few seconds, with its buttons, to try it out. */
    @PluginMethod
    fun testNativeReminder(call: PluginCall) {
        val parsed = Reminders.parse(org.json.JSONArray().put(call.data)).firstOrNull()
        if (parsed == null) { call.reject("bad reminder"); return }
        val item = parsed.copy(id = parsed.id and 0x0FFFFFFF, at = 0L)
        Reminders.schedule(context, item, System.currentTimeMillis() + 5_000L, once = true)
        call.resolve(JSObject().put("ok", true))
    }

    /** "Done" taps made from notifications since the last call. */
    @PluginMethod
    fun takeReminderActions(call: PluginCall) {
        val q = Reminders.takeQueue(context)
        call.resolve(JSObject().put("actions", JSArray(q.toString())))
    }

    /** { supported, placed }: can this launcher add widgets from inside the app, and how many AURA widgets are on screen. */
    @PluginMethod
    fun widgetStatus(call: PluginCall) {
        val mgr = AppWidgetManager.getInstance(context)
        val cn = ComponentName(context, AuraWidgetProvider::class.java)
        val supported = Build.VERSION.SDK_INT >= 26 && mgr.isRequestPinAppWidgetSupported
        call.resolve(JSObject().put("supported", supported).put("placed", mgr.getAppWidgetIds(cn).size))
    }

    /** Asks the launcher to place the AURA widget; the person confirms in the launcher's own dialog. */
    @PluginMethod
    fun pinWidget(call: PluginCall) {
        val mgr = AppWidgetManager.getInstance(context)
        val cn = ComponentName(context, AuraWidgetProvider::class.java)
        if (Build.VERSION.SDK_INT >= 26 && mgr.isRequestPinAppWidgetSupported) {
            val asked = try { mgr.requestPinAppWidget(cn, null, null) } catch (e: Exception) { false }
            call.resolve(JSObject().put("supported", true).put("asked", asked))
        } else {
            call.resolve(JSObject().put("supported", false).put("asked", false))
        }
    }

    @PluginMethod
    fun clearWidget(call: PluginCall) {
        context.getSharedPreferences(AuraWidgetProvider.PREFS, Context.MODE_PRIVATE).edit().clear().apply()
        AuraWidgetProvider.refreshAll(context)
        call.resolve()
    }

    // ------------------------------------------------------------ fingerprint unlock
    //
    // The vault secret is encrypted with an AES key that lives in Android's
    // Keystore (secure hardware where available). The key can only be used after
    // a strong biometric check, and is destroyed if fingerprints change.

    private val bioAlias = "aura_vault_bio_key"
    private val bioPrefs get() = context.getSharedPreferences("aura_bio", Context.MODE_PRIVATE)

    private fun bioKey(create: Boolean): SecretKey? {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (ks.getKey(bioAlias, null) as? SecretKey)?.let { return it }
        if (!create) return null
        val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        gen.init(
            KeyGenParameterSpec.Builder(bioAlias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .setUserAuthenticationRequired(true)
                .setInvalidatedByBiometricEnrollment(true)
                .build()
        )
        return gen.generateKey()
    }

    private fun dropBio() {
        try { KeyStore.getInstance("AndroidKeyStore").apply { load(null) }.deleteEntry(bioAlias) } catch (_: Exception) {}
        bioPrefs.edit().clear().apply()
    }

    private fun bioState(): String = when (BiometricManager.from(context).canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG)) {
        BiometricManager.BIOMETRIC_SUCCESS -> "ready"
        BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED -> "not-enrolled"
        else -> "unavailable"
    }

    /** { state: "ready" | "not-enrolled" | "unavailable", enabled: boolean } */
    @PluginMethod
    fun biometricStatus(call: PluginCall) {
        call.resolve(JSObject().put("state", bioState()).put("enabled", bioPrefs.contains("ct")))
    }

    private fun prompt(call: PluginCall, cipher: Cipher, subtitle: String, onOk: (Cipher) -> Unit) {
        val act = activity ?: run { call.reject("no activity"); return }
        act.runOnUiThread {
            val bp = BiometricPrompt(act, ContextCompat.getMainExecutor(context), object : BiometricPrompt.AuthenticationCallback() {
                override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                    val c = result.cryptoObject?.cipher
                    if (c == null) call.reject("no cipher") else try { onOk(c) } catch (e: Exception) { call.reject("crypto failed") }
                }
                override fun onAuthenticationError(code: Int, msg: CharSequence) {
                    call.resolve(JSObject().put("ok", false).put("cancelled", true).put("message", msg.toString()))
                }
            })
            val info = BiometricPrompt.PromptInfo.Builder()
                .setTitle("Unlock AURA")
                .setSubtitle(subtitle)
                .setNegativeButtonText("Use password")
                .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG)
                .build()
            bp.authenticate(info, BiometricPrompt.CryptoObject(cipher))
        }
    }

    /** Stores the vault secret behind the fingerprint. { secret } -> { ok } */
    @PluginMethod
    fun biometricEnable(call: PluginCall) {
        val secret = call.getString("secret") ?: run { call.reject("missing secret"); return }
        if (bioState() != "ready") { call.reject("fingerprint not available"); return }
        try {
            dropBio()
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE, bioKey(true))
            prompt(call, cipher, "Confirm your fingerprint to turn it on") { c ->
                val ct = c.doFinal(secret.toByteArray(Charsets.UTF_8))
                bioPrefs.edit()
                    .putString("ct", Base64.encodeToString(ct, Base64.NO_WRAP))
                    .putString("iv", Base64.encodeToString(c.iv, Base64.NO_WRAP))
                    .apply()
                call.resolve(JSObject().put("ok", true))
            }
        } catch (e: Exception) {
            dropBio(); call.reject("could not set up fingerprint unlock")
        }
    }

    /** Asks for the fingerprint and returns { ok, secret? }. */
    @PluginMethod
    fun biometricUnlock(call: PluginCall) {
        val ct = bioPrefs.getString("ct", null); val iv = bioPrefs.getString("iv", null)
        if (ct == null || iv == null) { call.resolve(JSObject().put("ok", false).put("message", "not enabled")); return }
        try {
            val key = bioKey(false) ?: run { dropBio(); call.resolve(JSObject().put("ok", false).put("reset", true)); return }
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, Base64.decode(iv, Base64.NO_WRAP)))
            prompt(call, cipher, "Touch the fingerprint sensor") { c ->
                val secret = String(c.doFinal(Base64.decode(ct, Base64.NO_WRAP)), Charsets.UTF_8)
                call.resolve(JSObject().put("ok", true).put("secret", secret))
            }
        } catch (e: KeyPermanentlyInvalidatedException) {
            dropBio(); call.resolve(JSObject().put("ok", false).put("reset", true).put("message", "Fingerprints changed. Unlock with your password and turn fingerprint unlock on again."))
        } catch (e: Exception) {
            call.reject("fingerprint unlock failed")
        }
    }

    @PluginMethod
    fun biometricDisable(call: PluginCall) {
        dropBio(); call.resolve()
    }

    // --------------------------------------------------------- alarm and calendar

    @PluginMethod
    fun setAlarm(call: PluginCall) {
        val i = Intent(AlarmClock.ACTION_SET_ALARM)
            .putExtra(AlarmClock.EXTRA_HOUR, call.getInt("hour") ?: 7)
            .putExtra(AlarmClock.EXTRA_MINUTES, call.getInt("minute") ?: 0)
            .putExtra(AlarmClock.EXTRA_MESSAGE, call.getString("label") ?: "AURA")
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        context.startActivity(i)
        call.resolve()
    }

    @PluginMethod
    fun addCalendarEvent(call: PluginCall) {
        val begin = call.getLong("startMillis") ?: System.currentTimeMillis()
        val i = Intent(Intent.ACTION_INSERT).setData(CalendarContract.Events.CONTENT_URI)
            .putExtra(CalendarContract.Events.TITLE, call.getString("title") ?: "AURA event")
            .putExtra(CalendarContract.EXTRA_EVENT_BEGIN_TIME, begin)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        context.startActivity(i)
        call.resolve()
    }

    // ---------------------------------------------------------------- phone control (Work 1)
    // Method names match app/src/native/control.ts and app/src/aura/auraBridge.ts.

    private fun modeToJs(o: org.json.JSONObject): JSObject = JSObject.fromJSONObject(o)

    @PluginMethod
    fun setMode(call: PluginCall) {
        val m = call.getObject("modeConfig") ?: run { call.reject("modeConfig is required"); return }
        val wasHolding = ControlStore.notifPolicy(context) != "normal"
        ControlStore.setMode(context, org.json.JSONObject(m.toString()))
        // Leaving a quiet mode: tell the person what AURA held for them.
        val held = ControlStore.held(context).length()
        if (wasHolding && ControlStore.notifPolicy(context) == "normal" && held > 0) {
            ControlNotify.post(context, 4301, "AURA held $held notification${if (held == 1) "" else "s"}", "Open AURA to see your digest.")
        }
        call.resolve()
    }

    @PluginMethod
    fun getActiveMode(call: PluginCall) {
        call.resolve(JSObject().put("modeConfig", modeToJs(ControlStore.mode(context))))
    }

    /** "Aura stop": Free mode, every lock removed, Do Not Disturb off. */
    @PluginMethod
    fun stopEverything(call: PluginCall) {
        ControlStore.stopEverything(context)
        call.resolve()
    }

    /** Finds an installed app by its name ("Instagram" -> com.instagram.android). */
    private fun findPackage(name: String): Pair<String, String>? {
        val pm = context.packageManager
        if (name.contains('.')) return try { pm.getApplicationInfo(name, 0); name to UsageCalc.label(context, name) } catch (e: Exception) { null }
        val launcher = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
        val apps = pm.queryIntentActivities(launcher, 0).map { it.activityInfo.packageName to it.loadLabel(pm).toString() }
        val want = name.trim().lowercase()
        return apps.firstOrNull { it.second.lowercase() == want }
            ?: apps.firstOrNull { it.second.lowercase().startsWith(want) }
            ?: apps.firstOrNull { it.second.lowercase().contains(want) }
    }

    @PluginMethod
    fun findApp(call: PluginCall) {
        val hit = findPackage(call.getString("name") ?: "")
        call.resolve(if (hit == null) JSObject().put("found", false) else JSObject().put("found", true).put("pkg", hit.first).put("label", hit.second))
    }

    @PluginMethod
    fun setFocusTier(call: PluginCall) {
        val names = call.getArray("apps")?.toList<String>() ?: emptyList()
        val pkgs = names.mapNotNull { findPackage(it)?.first }.distinct()
        val tier = call.getInt("tier") ?: 2
        val until = call.getString("until")?.let {
            try { java.time.OffsetDateTime.parse(it).toInstant().toEpochMilli() } catch (e: Exception) {
                try { java.time.Instant.parse(it).toEpochMilli() } catch (e2: Exception) { 0L }
            }
        } ?: 0L
        ControlStore.setFocus(context, pkgs, tier, until)
        val m = ControlStore.mode(context).put("apps", org.json.JSONArray(pkgs)).put("focusTier", tier)
        if (until > 0) m.put("until", java.time.Instant.ofEpochMilli(until).toString()) else m.remove("until")
        ControlStore.setMode(context, m)
        call.resolve(JSObject().put("apps", JSArray(pkgs)).put("needsAccess", !ControlStore.accessibilityOn(context)))
    }

    @PluginMethod
    fun setContactTier(call: PluginCall) {
        val id = call.getString("contactId") ?: run { call.reject("contactId is required"); return }
        val tier = call.getString("tier") ?: "inform"
        if (tier !in setOf("critical", "inform", "auto", "block")) { call.reject("Unknown tier"); return }
        ControlStore.setContactTier(context, id, tier, call.getString("name"))
        call.resolve()
    }

    @PluginMethod
    fun getCallLog(call: PluginCall) {
        call.resolve(JSObject().put("entries", JSArray(ControlStore.calls(context).toString())))
    }

    @PluginMethod
    fun getHeldNotifications(call: PluginCall) {
        call.resolve(JSObject().put("notifications", JSArray(ControlStore.held(context).toString())))
    }

    @PluginMethod
    fun clearHeldNotifications(call: PluginCall) {
        ControlStore.clearHeld(context)
        call.resolve()
    }

    private fun callScreeningOn(): Boolean {
        if (Build.VERSION.SDK_INT < 29) return false
        val rm = context.getSystemService(android.app.role.RoleManager::class.java) ?: return false
        return rm.isRoleAvailable(android.app.role.RoleManager.ROLE_CALL_SCREENING) && rm.isRoleHeld(android.app.role.RoleManager.ROLE_CALL_SCREENING)
    }

    private fun granted(p: String) = ContextCompat.checkSelfPermission(context, p) == android.content.pm.PackageManager.PERMISSION_GRANTED

    /** Which phone-control accesses the person has given AURA. */
    @PluginMethod
    fun controlStatus(call: PluginCall) {
        call.resolve(
            JSObject()
                .put("focus", ControlStore.accessibilityOn(context))
                .put("notifications", ControlStore.notificationAccessOn(context))
                .put("dnd", ControlStore.dndAllowed(context))
                .put("callScreening", callScreeningOn())
                .put("callScreeningSupported", Build.VERSION.SDK_INT >= 29)
                .put("calendar", CalendarReader.allowed(context))
                .put("contacts", granted(Manifest.permission.READ_CONTACTS))
                .put("serverState", ControlStore.serverState(context))
        )
    }

    /** Opens the Android screen where the person turns an access on. */
    @PluginMethod
    fun openControlSettings(call: PluginCall) {
        when (call.getString("which")) {
            "callScreening" -> {
                if (Build.VERSION.SDK_INT < 29) { call.reject("Call filtering needs Android 10 or newer."); return }
                val rm = context.getSystemService(android.app.role.RoleManager::class.java)
                startActivityForResult(call, rm.createRequestRoleIntent(android.app.role.RoleManager.ROLE_CALL_SCREENING), "controlSettingsResult")
                return
            }
            "calendar" -> { requestPermissionForAlias("calendar", call, "controlPermResult"); return }
            "contacts" -> { requestPermissionForAlias("contacts", call, "controlPermResult"); return }
        }
        val action = when (call.getString("which")) {
            "focus" -> Settings.ACTION_ACCESSIBILITY_SETTINGS
            "notifications" -> Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS
            "dnd" -> Settings.ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS
            else -> { call.reject("Unknown setting"); return }
        }
        context.startActivity(Intent(action).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        call.resolve()
    }

    @ActivityCallback
    private fun controlSettingsResult(call: PluginCall?, result: ActivityResult) {
        call?.resolve(JSObject().put("granted", callScreeningOn()))
    }

    @PermissionCallback
    private fun controlPermResult(call: PluginCall) {
        val p = if (call.getString("which") == "calendar") Manifest.permission.READ_CALENDAR else Manifest.permission.READ_CONTACTS
        call.resolve(JSObject().put("granted", granted(p)))
    }

    @PluginMethod
    fun getNextUp(call: PluginCall) {
        val events = JSArray()
        for (e in CalendarReader.upcoming(context)) {
            events.put(JSObject().put("title", e.title).put("begin", e.begin).put("end", e.end).put("location", e.location))
        }
        call.resolve(JSObject().put("allowed", CalendarReader.allowed(context)).put("events", events))
    }

    @PluginMethod
    fun getBriefing(call: PluginCall) {
        call.resolve(JSObject().put("text", Briefing.text(context)))
    }

    @PluginMethod
    fun setBriefing(call: PluginCall) {
        BriefingWorker.schedule(context, call.getBoolean("enabled") ?: false, call.getInt("hour") ?: 7, call.getInt("minute") ?: 30)
        call.resolve()
    }

    /** Connects the phone to the AURA server's heartbeat (kill switch, rules). */
    @PluginMethod
    fun setHeartbeat(call: PluginCall) {
        val p = context.getSharedPreferences(HeartbeatWorker.PREFS, Context.MODE_PRIVATE)
        val on = call.getBoolean("on") ?: false
        if (on) {
            p.edit()
                .putString("server", call.getString("server")?.trimEnd('/'))
                .putString("token", call.getString("token"))
                .putString("device_id", call.getString("deviceId"))
                .putString("app_version", call.getString("appVersion") ?: "1.0.0")
                .putInt("rules_version", call.getInt("rulesVersion") ?: 0)
                .apply()
        } else {
            p.edit().remove("token").apply()
        }
        HeartbeatWorker.schedule(context, on)
        call.resolve()
    }

    @PluginMethod
    fun heartbeatStatus(call: PluginCall) {
        val p = context.getSharedPreferences(HeartbeatWorker.PREFS, Context.MODE_PRIVATE)
        call.resolve(
            JSObject()
                .put("on", p.getString("token", null) != null)
                .put("lastOk", p.getLong("last_ok", 0L))
                .put("lastError", p.getString("last_error", null))
                .put("serverState", ControlStore.serverState(context))
                .put("rulesChanged", p.getBoolean("rules_changed", false))
        )
    }

    /** "Call Mom": finds the contact and opens the dialer with the number (the person presses call). */
    @PluginMethod
    fun dialContact(call: PluginCall) {
        val name = call.getString("name") ?: ""
        var number: String? = null
        var shown = name
        if (granted(Manifest.permission.READ_CONTACTS) && name.isNotBlank()) {
            try {
                context.contentResolver.query(
                    android.provider.ContactsContract.CommonDataKinds.Phone.CONTENT_URI,
                    arrayOf(android.provider.ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME, android.provider.ContactsContract.CommonDataKinds.Phone.NUMBER),
                    "${android.provider.ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME} LIKE ?", arrayOf("%$name%"), null,
                )?.use { if (it.moveToFirst()) { shown = it.getString(0); number = it.getString(1) } }
            } catch (e: Exception) { /* no contacts provider */ }
        }
        val uri = if (number != null) android.net.Uri.parse("tel:${android.net.Uri.encode(number)}") else android.net.Uri.parse("tel:")
        context.startActivity(Intent(Intent.ACTION_DIAL, uri).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        call.resolve(JSObject().put("found", number != null).put("name", shown))
    }

    /**
     * Permission onboarding (frontend: aura/permissionSteps.ts). Runtime permissions
     * show Android's own prompt; the others open the right Settings page, and the
     * reply says whether the access is on right now.
     */
    @PluginMethod
    fun requestPermission(call: PluginCall) {
        when (call.getString("id")) {
            "microphone" -> requestPermissionForAlias("microphone", call, "onboardingPermResult")
            "calendar" -> requestPermissionForAlias("calendar", call, "onboardingPermResult")
            "postNotifications" ->
                if (Build.VERSION.SDK_INT >= 33) requestPermissionForAlias("postNotifications", call, "onboardingPermResult")
                else call.resolve(JSObject().put("granted", true))
            "callScreening" -> {
                if (Build.VERSION.SDK_INT < 29) { call.resolve(JSObject().put("granted", false)); return }
                if (callScreeningOn()) { call.resolve(JSObject().put("granted", true)); return }
                val rm = context.getSystemService(android.app.role.RoleManager::class.java)
                startActivityForResult(call, rm.createRequestRoleIntent(android.app.role.RoleManager.ROLE_CALL_SCREENING), "controlSettingsResult")
            }
            "accessibility", "notifications", "dnd", "usage" -> {
                val id = call.getString("id")
                val on = when (id) {
                    "accessibility" -> ControlStore.accessibilityOn(context)
                    "notifications" -> ControlStore.notificationAccessOn(context)
                    "dnd" -> ControlStore.dndAllowed(context)
                    else -> usageAllowed()
                }
                if (!on) {
                    val action = when (id) {
                        "accessibility" -> Settings.ACTION_ACCESSIBILITY_SETTINGS
                        "notifications" -> Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS
                        "dnd" -> Settings.ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS
                        else -> Settings.ACTION_USAGE_ACCESS_SETTINGS
                    }
                    context.startActivity(Intent(action).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                }
                call.resolve(JSObject().put("granted", on))
            }
            else -> call.reject("Unknown permission")
        }
    }

    @PermissionCallback
    private fun onboardingPermResult(call: PluginCall) {
        val p = when (call.getString("id")) {
            "microphone" -> Manifest.permission.RECORD_AUDIO
            "calendar" -> Manifest.permission.READ_CALENDAR
            else -> "android.permission.POST_NOTIFICATIONS"
        }
        call.resolve(JSObject().put("granted", granted(p)))
    }
}
