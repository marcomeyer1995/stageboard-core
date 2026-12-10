package de.stageboard.app;

import android.animation.ValueAnimator;
import android.app.Activity;
import android.graphics.Color;
import android.graphics.drawable.AnimatedVectorDrawable;
import android.graphics.drawable.Drawable;
import android.os.Build;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import android.widget.ImageView;

import java.util.ArrayList;
import java.util.List;

/**
 * The start animation over the WebView on a cold start (#783). Android's splash shows the empty logo
 * tile and leaves as soon as the window first draws; the WebView needs a few hundred ms more for its
 * first frame and then loads the app's JS for a second or two, during which its own animations stall.
 * So the animation plays here, natively: the tile in the splash's spot and size (288 dp icon area,
 * centred), the mark drawing itself into it and the name typed below it (animated vectors, run on
 * Android's render thread) - the same timeline as the page's start screen in the browser (both are
 * written from src/lib/logoDrawing.ts by tools/icons/render-icons.mjs).
 *
 * The cover goes once the animation is through and the page has drawn its start screen (index.html,
 * which shows the finished logo in the same spot), so it lifts without a jump.
 */
final class StartCover {
    /** The cover never outlives the page's own limit (bootScreen.ts, 10 s). */
    private static final long LIMIT_MS = 12_000;
    /** Where index.html puts the name: its top this far below the centre. */
    private static final int WORD_TOP_DP = 71;
    /** Logo and name together sit in the centre (index.html): the tile this far above it. Android's
     *  splash has it in the very centre, so the tile glides up from there (Marco, 2026-12-10: in
     *  landscape the name hanging below made the whole look too low). */
    private static final int LIFT_DP = 27;
    private static final long LIFT_MS = 300;

    private final View cover;
    private final List<Runnable> whenGone = new ArrayList<>();
    private boolean animationDone;
    private boolean pageShown;
    private boolean gone;

    private StartCover(Activity activity) {
        float density = activity.getResources().getDisplayMetrics().density;
        FrameLayout layout = new FrameLayout(activity);
        layout.setBackgroundColor(Color.BLACK);

        ImageView logo = new ImageView(activity);
        Drawable drawing = activity.getDrawable(R.drawable.splash_animated);
        logo.setImageDrawable(drawing);
        logo.setScaleType(ImageView.ScaleType.FIT_XY);
        int size = Math.round(288 * density);
        layout.addView(logo, new FrameLayout.LayoutParams(size, size, Gravity.CENTER));

        ImageView word = new ImageView(activity);
        Drawable name = activity.getDrawable(R.drawable.splash_wordmark);
        word.setImageDrawable(name);
        int wordHeight = name.getIntrinsicHeight();
        layout.addView(word, new FrameLayout.LayoutParams(name.getIntrinsicWidth(), wordHeight, Gravity.CENTER));
        float wordAt = WORD_TOP_DP * density + wordHeight / 2f;
        float lift = LIFT_DP * density;
        // How far the tile has glided up (0..1): it starts where the splash left it.
        float[] lifted = { 0f };
        // The tile's offset to the window's centre, from the last layout.
        float[] centreY = { 0f };

        ((ViewGroup) activity.getWindow().getDecorView()).addView(layout, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        cover = layout;
        // Centred on the whole window, like Android's splash and the page (which is drawn full screen):
        // during the first frames the window still keeps the status bar clear, so the cover starts
        // below it and its own centre is half a status bar too low - the logo jumped on a phone
        // (Xiaomi, 2026-12-07). Placed again on every layout, before it is drawn.
        View window = activity.getWindow().getDecorView();
        int[] at = new int[2];
        layout.addOnLayoutChangeListener((v, left, top, right, bottom, oldLeft, oldTop, oldRight, oldBottom) -> {
            layout.getLocationInWindow(at);
            float dx = window.getWidth() / 2f - (at[0] + layout.getWidth() / 2f);
            float dy = window.getHeight() / 2f - (at[1] + layout.getHeight() / 2f);
            logo.setTranslationX(dx);
            centreY[0] = dy;
            logo.setTranslationY(dy - lift * lifted[0]);
            word.setTranslationX(dx);
            word.setTranslationY(wordAt + dy);
        });

        // Through when it has run and the finished logo has stood still for a moment - at once when the
        // system's animations are off (the vectors then jump to their end).
        long through = Build.VERSION.SDK_INT < Build.VERSION_CODES.O || ValueAnimator.areAnimatorsEnabled()
            ? activity.getResources().getInteger(R.integer.start_total) + activity.getResources().getInteger(R.integer.start_hold)
            : 0;
        // From the cover's first frame on screen, like the page's animation from its first paint.
        logo.post(() -> {
            ValueAnimator glide = ValueAnimator.ofFloat(0f, 1f);
            glide.setDuration(LIFT_MS);
            glide.setInterpolator(new android.view.animation.DecelerateInterpolator());
            glide.addUpdateListener((a) -> {
                lifted[0] = (float) a.getAnimatedValue();
                logo.setTranslationY(centreY[0] - lift * lifted[0]);
            });
            glide.start();
            if (drawing instanceof AnimatedVectorDrawable) ((AnimatedVectorDrawable) drawing).start();
            if (name instanceof AnimatedVectorDrawable) ((AnimatedVectorDrawable) name).start();
            cover.postDelayed(this::animationThrough, through);
        });
        cover.postDelayed(this::remove, LIMIT_MS);
    }

    /** Puts the cover over the activity's content (call after the WebView is set up). */
    static StartCover show(Activity activity) {
        return new StartCover(activity);
    }

    /** The page has drawn its start screen; `then` runs once the cover is gone. UI thread. */
    void pageShown(Runnable then) {
        if (gone) {
            then.run();
            return;
        }
        whenGone.add(then);
        pageShown = true;
        if (animationDone) remove();
    }

    private void animationThrough() {
        if (animationDone) return;
        animationDone = true;
        if (pageShown) remove();
    }

    private void remove() {
        if (gone) return;
        gone = true;
        ViewGroup parent = (ViewGroup) cover.getParent();
        if (parent != null) parent.removeView(cover);
        for (Runnable r : whenGone) r.run();
        whenGone.clear();
    }
}
