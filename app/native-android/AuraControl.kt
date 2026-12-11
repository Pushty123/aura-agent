package `in`.phoenix.aura

import android.accessibilityservice.AccessibilityService
import android.app.Activity
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.os.Build
import android.os.Bundle
import android.os.CountDownTimer
import android.provider.Settings
import android.text.TextUtils
import android.view.Gravity
import android.view.accessibility.AccessibilityEvent
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import org.json.JSONArray
import org.json.JSONObject

/**
 * AURA phone control (Work 1, Android part): the active mode, Focus app locks,
 * contact tiers, the call log AURA keeps, and held notifications.
 *
 * Everything is stored on this phone only (app-private SharedPreferences) and
 * is never sent anywhere. Banking and UPI apps are never locked (hard rule).
 */
object ControlStore {
    const val PREFS = "aura_control"

    /** Hard rule hard.deny_apps: AURA never touches these (payments must always work). */
    val NEVER_LOCK = setOf(
        "com.google.android.apps.nbu.paisa.user", "net.one97.paytm", "com.phonepe.app",
        "in.org.npci.upiapp", "com.sbi.lotusintouch", "com.android.settings", "com.android.dialer",
        "com.google.android.dialer", "com.android.phone", "com.android.emergency",
    )

    private fun prefs(ctx: Context) = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    // ---------------- mode ----------------

    fun mode(ctx: Context): JSONObject {
        val m = try {
            JSONObject(prefs(ctx).getString("mode", null) ?: defaultMode().toString())
        } catch (e: Exception) { defaultMode() }
        // "Study mode for two hours": once the time is up, back to Free by itself.
        val until = m.optString("until", "")
        if (until.isNotEmpty()) {
            val end = try { java.time.Instant.parse(until).toEpochMilli() } catch (e: Exception) {
                try { java.time.OffsetDateTime.parse(until).toInstant().toEpochMilli() } catch (e2: Exception) { 0L }
            }
            if (end in 1..System.currentTimeMillis()) { stopEverything(ctx); return defaultMode() }
        }
        return m
    }

    fun defaultMode(): JSONObject = JSONObject()
        .put("id", "free").put("name", "Free").put("apps", JSONArray())
        .put("focusTier", 1).put("callPolicy", "all").put("notifPolicy", "normal").put("tone", "casual")

    fun setMode(ctx: Context, m: JSONObject) {
        prefs(ctx).edit().putString("mode", m.toString()).apply()
        applyDnd(ctx, m)
    }

    /** "Aura stop": back to Free, no locks, Do Not Disturb off. */
    fun stopEverything(ctx: Context) {
        prefs(ctx).edit().remove("focus").apply()
        setMode(ctx, defaultMode())
    }

    fun callPolicy(ctx: Context): String = mode(ctx).optString("callPolicy", "all")
    fun notifPolicy(ctx: Context): String = mode(ctx).optString("notifPolicy", "normal")

    // ---------------- Do Not Disturb ----------------

    fun dndAllowed(ctx: Context): Boolean =
        (ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).isNotificationPolicyAccessGranted

    /**
     * Sleep / Busy / Drive: phone DND in "priority only" so AURA's own call
     * filter decides who rings. Free / Office / Family: normal.
     */
    fun applyDnd(ctx: Context, m: JSONObject) {
        if (!dndAllowed(ctx)) return
        val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val quiet = m.optString("id") in setOf("sleep", "busy", "drive") ||
            m.optString("notifPolicy") == "silenced"
        try {
            nm.setInterruptionFilter(if (quiet) NotificationManager.INTERRUPTION_FILTER_PRIORITY else NotificationManager.INTERRUPTION_FILTER_ALL)
        } catch (e: SecurityException) { /* access was removed */ }
    }

    // ---------------- Focus (app locks) ----------------

    data class Focus(val apps: Set<String>, val tier: Int, val until: Long)

    fun focus(ctx: Context): Focus? {
        val raw = prefs(ctx).getString("focus", null) ?: return null
        return try {
            val o = JSONObject(raw)
            val arr = o.optJSONArray("apps") ?: JSONArray()
            val apps = (0 until arr.length()).map { arr.getString(it) }.filter { it !in NEVER_LOCK }.toSet()
            val until = o.optLong("until", 0L)
            if (until in 1..System.currentTimeMillis()) { prefs(ctx).edit().remove("focus").apply(); null }
            else Focus(apps, o.optInt("tier", 1), until)
        } catch (e: Exception) { null }
    }

    fun setFocus(ctx: Context, apps: List<String>, tier: Int, until: Long) {
        if (apps.isEmpty()) { prefs(ctx).edit().remove("focus").apply(); return }
        val o = JSONObject().put("apps", JSONArray(apps.filter { it !in NEVER_LOCK })).put("tier", tier.coerceIn(1, 3)).put("until", until)
        prefs(ctx).edit().putString("focus", o.toString()).apply()
    }

    /** Apps the person chose "let me in" for, until a time (tier 2 countdown). */
    fun allowedUntil(ctx: Context, pkg: String): Long = prefs(ctx).getLong("allow:$pkg", 0L)
    fun allowFor(ctx: Context, pkg: String, minutes: Int) =
        prefs(ctx).edit().putLong("allow:$pkg", System.currentTimeMillis() + minutes * 60_000L).apply()

    // ---------------- contacts and calls ----------------

    /** Last 10 digits: "+91 98765 43210" and "098765 43210" match. */
    fun normalize(number: String?): String = (number ?: "").filter { it.isDigit() }.takeLast(10)

    fun setContactTier(ctx: Context, contact: String, tier: String, name: String?) {
        val all = contacts(ctx)
        val key = normalize(contact).ifEmpty { contact.lowercase() }
        all.put(key, JSONObject().put("tier", tier).put("name", name ?: contact))
        prefs(ctx).edit().putString("contacts", all.toString()).apply()
    }

    fun contacts(ctx: Context): JSONObject = try { JSONObject(prefs(ctx).getString("contacts", "{}")!!) } catch (e: Exception) { JSONObject() }

    fun tierFor(ctx: Context, number: String?): String =
        contacts(ctx).optJSONObject(normalize(number))?.optString("tier") ?: "inform"

    fun logCall(ctx: Context, number: String, name: String, tier: String, outcome: String) {
        val today = java.time.LocalDate.now().toString()
        val old = calls(ctx)
        val keep = JSONArray()
        for (i in 0 until old.length()) {
            val o = old.getJSONObject(i)
            if (o.optString("at").startsWith(today)) keep.put(o)
        }
        keep.put(
            JSONObject().put("id", "call-${System.currentTimeMillis()}").put("name", name).put("number", number)
                .put("tier", tier).put("at", java.time.OffsetDateTime.now().toString()).put("outcome", outcome)
        )
        prefs(ctx).edit().putString("calls", keep.toString()).apply()
    }

    fun calls(ctx: Context): JSONArray = try { JSONArray(prefs(ctx).getString("calls", "[]")) } catch (e: Exception) { JSONArray() }

    // ---------------- held notifications ----------------

    fun hold(ctx: Context, item: JSONObject) {
        val old = held(ctx)
        val dayAgo = System.currentTimeMillis() - 24 * 3600_000L
        val keep = JSONArray()
        for (i in maxOf(0, old.length() - 199) until old.length()) {
            val o = old.getJSONObject(i)
            if (o.optLong("ts") > dayAgo) keep.put(o)
        }
        keep.put(item)
        prefs(ctx).edit().putString("held", keep.toString()).apply()
    }

    fun held(ctx: Context): JSONArray = try { JSONArray(prefs(ctx).getString("held", "[]")) } catch (e: Exception) { JSONArray() }
    fun clearHeld(ctx: Context) = prefs(ctx).edit().remove("held").apply()

    // ---------------- remote state from the server (kill switch) ----------------

    fun serverState(ctx: Context): String = prefs(ctx).getString("server_state", "trusted")!!
    fun setServerState(ctx: Context, state: String, wipe: Boolean) {
        prefs(ctx).edit().putString("server_state", state).putBoolean("wipe", wipe).apply()
        // amber / red / black: freeze every AURA part.
        if (state != "trusted") stopEverything(ctx)
    }

    /** Every AURA part is frozen while the server says the phone is not trusted. */
    fun frozen(ctx: Context): Boolean = serverState(ctx) != "trusted"

    fun accessibilityOn(ctx: Context): Boolean {
        val want = ComponentName(ctx, FocusAccessibilityService::class.java).flattenToString()
        val enabled = Settings.Secure.getString(ctx.contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES) ?: return false
        val split = TextUtils.SimpleStringSplitter(':').apply { setString(enabled) }
        return split.any { it.equals(want, ignoreCase = true) }
    }

    fun notificationAccessOn(ctx: Context): Boolean =
        NotificationManagerCompat.getEnabledListenerPackages(ctx).contains(ctx.packageName)
}

/** Small helper for AURA's own status notifications. */
object ControlNotify {
    private const val CHANNEL = "aura_control"

    fun post(ctx: Context, id: Int, title: String, body: String) {
        val nm = NotificationManagerCompat.from(ctx)
        if (!nm.areNotificationsEnabled()) return
        if (Build.VERSION.SDK_INT >= 26) {
            (ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).createNotificationChannel(
                NotificationChannel(CHANNEL, "AURA modes and briefing", NotificationManager.IMPORTANCE_DEFAULT)
            )
        }
        val open = ctx.packageManager.getLaunchIntentForPackage(ctx.packageName)
        val pi = open?.let { PendingIntent.getActivity(ctx, 7, it, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT) }
        val n = NotificationCompat.Builder(ctx, CHANNEL)
            .setSmallIcon(ctx.applicationInfo.icon)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setAutoCancel(true)
            .apply { if (pi != null) setContentIntent(pi) }
            .build()
        try { nm.notify(id, n) } catch (e: SecurityException) { /* not allowed */ }
    }
}

/**
 * Focus: notices when a locked app comes to the front and answers by tier.
 * 1 = a gentle nudge, 2 = a 10-second pause screen, 3 = a lock screen.
 * Only the package name of the app in front is read; no screen content.
 */
class FocusAccessibilityService : AccessibilityService() {
    private var lastNudge = 0L

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (event?.eventType != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) return
        val pkg = event.packageName?.toString() ?: return
        if (pkg == packageName || pkg in ControlStore.NEVER_LOCK) return
        if (ControlStore.frozen(this)) return
        val focus = ControlStore.focus(this) ?: return
        if (pkg !in focus.apps) return
        if (ControlStore.allowedUntil(this, pkg) > System.currentTimeMillis()) return
        val label = UsageCalc.label(this, pkg)
        when (focus.tier) {
            1 -> if (System.currentTimeMillis() - lastNudge > 60_000) {
                lastNudge = System.currentTimeMillis()
                ControlNotify.post(this, 4101, "Focus time", "You opened $label. Is this what you meant to do?")
            }
            else -> startActivity(
                Intent(this, FocusBlockActivity::class.java)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
                    .putExtra("pkg", pkg).putExtra("label", label).putExtra("tier", focus.tier)
                    .putExtra("until", focus.until)
            )
        }
    }

    override fun onInterrupt() {}
}

/** The screen shown over a locked app. Built in code so it needs no layout files. */
class FocusBlockActivity : Activity() {
    private var timer: CountDownTimer? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val pkg = intent.getStringExtra("pkg") ?: ""
        val label = intent.getStringExtra("label") ?: "This app"
        val tier = intent.getIntExtra("tier", 2)
        val until = intent.getLongExtra("until", 0L)
        val d = resources.displayMetrics.density
        val teal = Color.parseColor("#35CFC8")

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(Color.parseColor("#070F0D"))
            setPadding((32 * d).toInt(), (32 * d).toInt(), (32 * d).toInt(), (32 * d).toInt())
        }
        fun text(s: String, size: Float, color: Int, bold: Boolean = false) = TextView(this).apply {
            this.text = s; textSize = size; setTextColor(color); gravity = Gravity.CENTER
            if (bold) setTypeface(typeface, Typeface.BOLD)
            setPadding(0, (8 * d).toInt(), 0, (8 * d).toInt())
        }
        root.addView(text("AURA Focus", 14f, teal, true))
        root.addView(text(if (tier >= 3) "$label is locked" else "Take a breath", 26f, Color.WHITE, true))
        val untilText = if (until > 0) " until " + java.text.DateFormat.getTimeInstance(java.text.DateFormat.SHORT).format(java.util.Date(until)) else ""
        root.addView(
            text(
                if (tier >= 3) "You asked AURA to keep $label closed$untilText. Say \"Aura stop\" or unlock it in AURA."
                else "You asked AURA to help you focus$untilText. You can still open $label in a few seconds.",
                16f, Color.parseColor("#B8C7C3")
            )
        )
        val home = Button(this).apply {
            text = "Back to focus"
            setOnClickListener { goHome() }
        }
        root.addView(home)
        if (tier == 2) {
            val open = Button(this).apply { isEnabled = false; text = "Open $label in 10" }
            root.addView(open)
            timer = object : CountDownTimer(10_000, 1_000) {
                override fun onTick(ms: Long) { open.text = "Open $label in ${(ms / 1000) + 1}" }
                override fun onFinish() {
                    open.isEnabled = true
                    open.text = "Open $label for 5 minutes"
                    open.setOnClickListener {
                        ControlStore.allowFor(this@FocusBlockActivity, pkg, 5)
                        packageManager.getLaunchIntentForPackage(pkg)?.let { startActivity(it) }
                        finish()
                    }
                }
            }.start()
        }
        setContentView(root)
    }

    private fun goHome() {
        startActivity(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        finish()
    }

    @Deprecated("Back goes home, not into the locked app")
    override fun onBackPressed() = goHome()

    override fun onDestroy() {
        timer?.cancel()
        super.onDestroy()
    }
}
