package com.yashbuild.flashdrop.nearby;

import java.util.Locale;
import java.util.Objects;

/** Shared, Android-independent transfer validation. */
public final class TransferRules {
    private TransferRules() {}
    public static String safeName(String value) {
        String s = Objects.toString(value, "file").replaceAll("[\\p{Cntrl}\\\\/:*?\"<>|]", "_").replaceAll("[\\u202A-\\u202E\\u2066-\\u2069]", "_").trim();
        if (s.isEmpty() || s.equals(".") || s.equals("..")) return "file";
        if (s.length() > 180) s = s.substring(0, 180);
        if (s.charAt(0) == '.') s = "_" + s.substring(1);
        return s;
    }
    public static long addSize(long a, long b) {
        if (a < 0 || b < 0) throw new IllegalArgumentException("Unknown size");
        return Math.addExact(a,b);
    }
    public static int progress(long bytes, long total) {
        if (total <= 0 || bytes <= 0) return 0;
        return (int)Math.min(100, Math.floor(100.0 * bytes / total));
    }
    public static String speed(long bytes, long elapsedMillis) {
        return String.format(Locale.US,"%.2f MB/s", Math.max(0,bytes)/1000000.0/Math.max(.001,elapsedMillis/1000.0));
    }
    public static boolean complete(long expected, long actual) { return expected >= 0 && actual == expected; }
    public static boolean fits(long size, long available) { return size >= 0 && available >= size; }
}
