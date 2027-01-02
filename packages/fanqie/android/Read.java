package org.inkrail.fanqie;

import android.accessibilityservice.AccessibilityServiceInfo;
import android.app.Instrumentation;
import android.app.UiAutomation;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.Rect;
import android.os.Bundle;
import android.os.SystemClock;
import android.util.Base64;
import android.view.InputDevice;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Reads only the official reader's visible text selection preview. This is
 * a self-targeted test APK for Inkrail's dedicated Android emulator. It has
 * no network, file or clipboard permissions and never selects a share target.
 */
public final class Read extends Instrumentation {
    private static final String APP = "com.dragon.read";
    private static final int WIDTH = 1080, HEIGHT = 2160;
    private UiAutomation ui;
    private Bundle args;
    private long start;
    private int pages, total;
    private final ArrayList<String> paragraphs = new ArrayList<>();
    private final StringBuilder trace = new StringBuilder();

    @Override public void onCreate(Bundle extras) {
        args = extras;
        start();
    }

    private static long now() { return SystemClock.uptimeMillis(); }
    private static void waitMs(long time) { SystemClock.sleep(time); }
    private void mark(String message) { trace.append(now() - start).append(":").append(message).append(' '); }
    private static String plain(String value) { return value.replaceAll("[\\s　]+", ""); }

    private static final class Stop extends Exception {
        Stop(String reason) { super(reason); }
    }

    private AccessibilityNodeInfo active() throws Stop {
        AccessibilityNodeInfo root = ui.getRootInActiveWindow();
        if (root != null && !APP.contentEquals(String.valueOf(root.getPackageName()))) throw new Stop("foreground");
        return root;
    }

    private AccessibilityNodeInfo find(AccessibilityNodeInfo root, String id, String text) {
        if (root == null) return null;
        for (AccessibilityNodeInfo node : root.findAccessibilityNodeInfosByViewId(APP + ":id/" + id)) {
            if (node.isVisibleToUser() && APP.contentEquals(String.valueOf(node.getPackageName())) &&
                (text == null || text.contentEquals(String.valueOf(node.getText())))) return node;
        }
        return null;
    }

    private static String label(AccessibilityNodeInfo node) {
        return node == null || node.getText() == null ? "" : node.getText().toString();
    }

    private AccessibilityNodeInfo waitFor(String id, String text, long ms) throws Stop {
        long until = now() + ms;
        do {
            AccessibilityNodeInfo root = active();
            if (find(root, id, text) != null) return root;
            if (find(root, "dfz", null) != null) throw new Stop("unavailable");
            waitMs(90);
        } while (now() < until);
        throw new Stop("missing-" + id);
    }

    // Fanqie can replace the page counter with an update notice and a
    // recommendation carousel at the end of a serial. Exclude that entire
    // panel from both text selection and selection-handle detection.
    private int textBottom(AccessibilityNodeInfo root) throws Stop {
        AccessibilityNodeInfo marker = find(root, "f6z", null);
        if (marker != null && find(root, "h7c", null) != null) {
            AccessibilityNodeInfo parent = marker.getParent();
            AccessibilityNodeInfo container = parent == null ? null : parent.getParent();
            if (container == null || !(APP + ":id/container").equals(container.getViewIdResourceName()))
                throw new Stop("footer");
            Rect box = new Rect();
            container.getBoundsInScreen(box);
            if (box.left != 0 || box.right != WIDTH || box.top < 120 || box.top >= HEIGHT)
                throw new Stop("footer-bounds");
            return box.top;
        }
        if (find(root, "h77", null) == null) return 0;
        // A short page can also have a separate video offer at its foot.
        // Never press it or count its label as another line in the chapter.
        AccessibilityNodeInfo offer = find(root, "fem", null);
        if (offer != null && find(root, "kdp", null) != null) {
            Rect box = new Rect();
            offer.getBoundsInScreen(box);
            if (box.top < 1700 || box.top >= HEIGHT) throw new Stop("offer-bounds");
            return Math.min(box.top, HEIGHT - 58);
        }
        return HEIGHT - 58;
    }

    private AccessibilityNodeInfo reader(long ms) throws Stop {
        long until = now() + ms;
        do {
            AccessibilityNodeInfo root = active();
            if (find(root, "dfz", null) != null) throw new Stop("unavailable");
            if (find(root, "gmv", null) != null && !label(find(root, "jfn", null)).isEmpty()
                    && textBottom(root) > 0) return root;
            waitMs(100);
        } while (now() < until);
        throw new Stop("reader");
    }

    private void touch(long down, int action, float x, float y) throws Stop {
        MotionEvent ev = MotionEvent.obtain(down, now(), action, x, y, 0);
        ev.setSource(InputDevice.SOURCE_TOUCHSCREEN);
        boolean sent = ui.injectInputEvent(ev, false);
        ev.recycle();
        if (!sent) throw new Stop("touch");
    }

    private void press(int x, int y, int hold) throws Stop {
        long t = now();
        touch(t, MotionEvent.ACTION_DOWN, x, y);
        waitMs(hold);
        touch(t, MotionEvent.ACTION_UP, x, y);
    }

    private void drag(int x, int y, int endX, int endY) throws Stop {
        long t = now();
        touch(t, MotionEvent.ACTION_DOWN, x, y);
        for (int i = 1; i <= 11; i++) {
            waitMs(16);
            touch(t, MotionEvent.ACTION_MOVE, x + (endX - x) * i / 11f, y + (endY - y) * i / 11f);
        }
        waitMs(35);
        touch(t, MotionEvent.ACTION_UP, endX, endY);
    }

    private void back() throws Stop {
        long t = now();
        for (int action : new int[] { KeyEvent.ACTION_DOWN, KeyEvent.ACTION_UP }) {
            KeyEvent key = new KeyEvent(t, now(), action, KeyEvent.KEYCODE_BACK, 0, 0, -1, 0, 0, InputDevice.SOURCE_KEYBOARD);
            ui.injectInputEvent(key, false);
            waitMs(40);
        }
        reader(2500);
    }

    // Pixel positions are used only to find a paragraph and the two selection
    // handles. All novel text comes from the app's own plain text preview.
    private int[] pixels() throws Stop {
        Bitmap image = ui.takeScreenshot();
        if (image == null || image.getWidth() != WIDTH || image.getHeight() != HEIGHT) throw new Stop("display");
        int[] data = new int[WIDTH * HEIGHT];
        image.getPixels(data, 0, WIDTH, 0, 0, WIDTH, HEIGHT);
        image.recycle();
        return data;
    }

    private List<Rect> rows(boolean first, int bottom) throws Stop {
        int[] data = pixels();
        List<Rect> lines = new ArrayList<>();
        // The default beige paper, 16–24 sp text are used.
        // A popup, custom theme or blank frame should never receive gestures.
        for (int y = 86; y < bottom; y += 60) {
            for (int x : new int[] { 14, WIDTH - 14 }) {
                int c = data[y * WIDTH + x];
                if (Math.abs(Color.red(c) - 232) > 9 || Math.abs(Color.green(c) - 227) > 9 ||
                    Math.abs(Color.blue(c) - 206) > 9) throw new Stop("background");
            }
        }
        Rect row = null;
        for (int y = 72; y < bottom; y++) {
            int left = WIDTH, right = 0, ink = 0;
            for (int x = 26; x < WIDTH - 26; x++) {
                if (Color.green(data[y * WIDTH + x]) < 135) {
                    if (left == WIDTH) left = x;
                    right = x;
                    ink++;
                }
            }
            if (ink < 2) continue;
            if (row == null || y - row.bottom > 8) {
                row = new Rect(left, y, right + 1, y + 1);
                lines.add(row);
            } else row.union(left, y, right + 1, y + 1);
        }
        if (lines.size() == 0 || lines.get(0).top > 165) throw new Stop("blank");
        if (first) {
            Rect title = lines.remove(0);
            if (title.height() < 29 || title.left > 70) throw new Stop("heading");
            while (lines.size() > 1 && lines.get(0).height() >= title.height() - 1) lines.remove(0);
        }
        if (lines.isEmpty() || lines.get(0).height() > 52 || lines.get(0).left > 190)
            throw new Stop("layout");
        return lines;
    }

    private int[] handle(int[] data, int bottomLimit, boolean start) throws Stop {
        int top = -1, left = 0, right = 0, bottom = 0;
        int max = Math.min(HEIGHT - 40, bottomLimit + 18);
        for (int y = start ? 56 : max; y >= 56 && y <= max; y += start ? 1 : -1) {
            int l = WIDTH, r = 0, n = 0;
            for (int x = 20; x < WIDTH - 20; x++) {
                int c = data[y * WIDTH + x];
                if (Color.red(c) > 175 && Color.red(c) < 228 && Color.green(c) > 93 &&
                    Color.green(c) < 157 && Color.blue(c) < 51) {
                    l = Math.min(x, l);
                    r = x;
                    n++;
                }
            }
            if (n >= 4 && n <= 13 && r - l <= 13) {
                if (top < 0) { bottom = y; left = l; right = r; }
                top = y;
            } else if (top >= 0) {
                if (Math.abs(bottom - top) >= 4 && Math.abs(bottom - top) <= 14) return new int[] { (left+right)/2, (top+bottom)/2 };
                top = -1;
            }
        }
        throw new Stop("selection-handle");
    }

    private String select(List<Rect> lines, int bottom) throws Exception {
        Rect first = lines.get(0), last = lines.get(lines.size() - 1);
        mark("lines=" + lines.size() + ",x=" + first.left + ",y=" + first.centerY() + "-" + last.bottom);
        if (find(reader(1200), "jet", null) != null) throw new Stop("menu");
        press(Math.min(first.left + 74, first.centerX()), first.centerY(), 710);
        waitFor("jr3", "复制", 2400);
        waitMs(100);
        // A very short paragraph can put both touch targets within a
        // fingertip of one another. Dragging one can shift the other past
        // the first line. Verify both ends against the page before copying.
        int previousX = -1, previousY = -1;
        for (int attempt = 0; ; attempt++) {
            int[] data = pixels();
            int[] from = handle(data, bottom, true);
            int[] to = handle(data, bottom, false);
            mark("range=" + from[0] + "," + from[1] + "-" + to[0] + "," + to[1]);
            if (from[1] >= to[1]) throw new Stop("selection-order");
            boolean atStart = from[1] < first.top && from[0] <= first.left + 16;
            boolean atEnd = to[1] >= last.bottom && to[0] >= last.right - 12;
            // On the final short page the footer can reflow the text
            // during a long press. A stationary end handle after two
            // drags means we reached the last selectable character.
            // The chapter still has to pass the independent length check.
            boolean settled = attempt >= 2 && to[0] == previousX && to[1] == previousY;
            if (atStart && (atEnd || settled)) break;
            previousX = to[0];
            previousY = to[1];
            if (attempt >= 3) throw new Stop("partial-selection");
            if (!atStart) {
                drag(from[0], from[1], 32, Math.max(62, first.top - 16));
            } else {
                drag(to[0], to[1], WIDTH - 32, Math.min(last.bottom + 23, bottom - 7));
            }
            waitMs(200);
            waitFor("jr3", "复制", 2000);
        }
        AccessibilityNodeInfo root = waitFor("jr3", "复制", 2000);
        AccessibilityNodeInfo copy = find(root, "jr3", "复制");
        if (copy == null || !copy.isEnabled() || !copy.performAction(AccessibilityNodeInfo.ACTION_CLICK))
            throw new Stop("copy-unavailable");
        root = waitFor("j0", "分享该段落", 4000);
        String text = label(find(root, "text", null));
        if (text.trim().isEmpty()) throw new Stop("empty-selection");
        back();
        return text;
    }

    private String selectedTitle(String expected) throws Exception {
        // The running header on the first page shows the book title. For a
        // single-page chapter, verify the highlighted entry in the directory.
        AccessibilityNodeInfo root = reader(2000);
        if (find(root, "jet", "目录") == null) {
            press(WIDTH / 2, HEIGHT / 2, 60);
            waitMs(420);
        }
        root = waitFor("jet", "目录", 2000);
        Rect button = new Rect();
        find(root, "jet", "目录").getBoundsInScreen(button);
        press(button.centerX(), button.centerY(), 60);
        waitMs(520);
        root = waitFor("b8m", null, 2000);
        String confirmed = null;
        for (AccessibilityNodeInfo node : root.findAccessibilityNodeInfosByViewId(APP + ":id/b8m")) {
            Rect r = new Rect();
            node.getBoundsInScreen(r);
            if (node.isVisibleToUser() && r.left == 56 && plain(expected).equals(plain(label(node)))) {
                confirmed = label(node);
                break;
            }
        }
        back();
        if (confirmed == null) throw new Stop("unverified-title");
        return confirmed;
    }

    private String read(String title, String prefix, int expected) throws Exception {
        String prior = "";
        long until = now() + 110000;
        String confirmed = "";
        while (pages < 80 && now() < until) {
            AccessibilityNodeInfo root = reader(pages == 0 ? 15000 : 3500);
            if (pages == 0) {
                // The initial link can briefly show the title before the
                // reader toolbar settles. Wait before inspecting its state.
                waitMs(450);
                root = reader(1800);
            }
            if (find(root, "jet", "目录") != null && pages == 0) {
                press(WIDTH / 2, HEIGHT / 2, 65);
                waitMs(500);
                root = reader(1800);
            }
            String header = label(find(root, "jfn", null));
            if (pages > 0) {
                if (!plain(title).equals(plain(header))) throw new Stop("different-chapter");
                confirmed = header;
            }
            mark("page=" + label(find(root, "jwk", null)));
            int bottom = textBottom(root);
            boolean finalPage = find(root, "f6z", null) != null;
            List<Rect> lines = rows(pages == 0, bottom);
            boolean continuation = pages > 0 && lines.get(0).left < 70;
            String body = select(lines, bottom);
            if (body.equals(prior)) throw new Stop("unchanged");
            prior = body;
            boolean first = true;
            for (String paragraph : body.split("\\r?\\n")) {
                String value = paragraph.trim();
                if (value.isEmpty()) continue;
                total += value.length();
                if (first && continuation) {
                    int i = paragraphs.size() - 1;
                    paragraphs.set(i, paragraphs.get(i) + value);
                } else paragraphs.add(value);
                first = false;
            }
            pages++;
            mark("total=" + total + (continuation ? "+" : ""));
            if (pages == 1 && !body.replace("\n", "").replace("\r", "").startsWith(prefix))
                throw new Stop("opening");
            if (total > expected) throw new Stop("overlong");
            if (total == expected) {
                if (confirmed.isEmpty()) return selectedTitle(title);
                return confirmed;
            }
            if (finalPage) throw new Stop("incomplete");
            waitMs(75);
            root = reader(2300);
            if (find(root, "jet", null) != null || find(root, "jr3", null) != null) throw new Stop("overlay");
            press(WIDTH - 150, HEIGHT / 2, 60);
            waitMs(400);
        }
        throw new Stop("limit");
    }

    private String decode(String key) throws Stop {
        String encoded = args.getString(key, "");
        if (!encoded.matches("[a-zA-Z0-9_-]{1,1000}")) throw new Stop("invalid-parameter");
        return new String(Base64.decode(encoded, Base64.URL_SAFE), StandardCharsets.UTF_8);
    }

    @Override public void onStart() {
        start = now();
        Bundle result = new Bundle();
        int code = 0;
        try {
            String bookId = args.getString("book", ""), chapterId = args.getString("chapter", "");
            String title = decode("title"), prefix = decode("prefix");
            int expected = Integer.parseInt(args.getString("expected", "0"));
            if (!bookId.matches("[1-9][0-9]{0,19}") || !chapterId.matches("[1-9][0-9]{0,19}") ||
                expected <= prefix.length() || expected > 50000) throw new Stop("invalid-parameter");
            ui = getUiAutomation();
            AccessibilityServiceInfo info = ui.getServiceInfo();
            info.flags |= AccessibilityServiceInfo.FLAG_REPORT_VIEW_IDS;
            ui.setServiceInfo(info);
            String actual = read(title, prefix, expected);
            JSONObject chapter = new JSONObject()
                .put("bookId", bookId).put("chapterId", chapterId)
                .put("title", actual).put("paragraphs", new JSONArray(paragraphs));
            result.putString("chapter", Base64.encodeToString(chapter.toString().getBytes(StandardCharsets.UTF_8), Base64.NO_WRAP));
            code = -1;
        } catch (Stop e) {
            result.putString("reason", e.getMessage());
        } catch (Exception e) {
            result.putString("reason", e.getClass().getSimpleName());
        }
        mark("done");
        result.putString("progress", trace.toString());
        finish(code, result);
    }
}
