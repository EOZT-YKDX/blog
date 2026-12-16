/**
 * 淡入上移（滚动进入视口时触发）——单向显现，永不回退
 * 渐进增强：隐藏态 .reveal 只由本脚本施加；脚本未执行或出错时内容保持可见。
 *
 * 规则：
 *   1. 卡片只能由隐藏 → 显示一次，显示后 data-revealed="1" 永久锁定，离开视口绝不重新隐藏；
 *   2. 显示后立即 unobserve，不再重复触发；
 *   3. 幂等初始化：window.__revealInitDone 防止脚本重复注入时重复建观察器，
 *      window.__revealInit 可重复调用，扫描并观察新增节点；
 *   4. 错峰延迟封顶 Math.min(index * 60, 240)；
 *   5. 移动端 WebView 兜底：load / pageshow / visibilitychange / touchend / DOMContentLoaded
 *      后强制显示当前视口内未显示的卡片；
 *   6. 不用负 rootMargin；threshold 0.01，rootMargin 底部给正值提前触发；
 *   7. 不支持 IntersectionObserver 时直接全部显示；
 *   8. MutationObserver 持续捕获动态渲染 / 筛选 / 分页新增的节点。
 */

(function () {
    "use strict";

    // 防止脚本被重复注入（PJAX / 页面切换）时重复创建观察器
    if (window.__revealInitDone) return;
    window.__revealInitDone = true;

    // 参与淡入上移的元素：首页作品/技术栈区块、内页正文区块，以及归档时间线卡片
    const REVEAL_SELECTOR = ".stack-strip, .work, .page-block:not(.timeline-block), .timeline-item:not(.skel-item)";

    // 进入视口最小可见比例（低阈值，避免移动端高卡片永远达不到）
    const REVEAL_THRESHOLD = 0.01;
    // 底部提前触发量（正值，不用负 rootMargin）
    const ROOT_MARGIN = "0px 0px 10% 0px";
    // 错峰：每张 60ms，封顶 240ms
    const STAGGER_STEP = 60;
    const STAGGER_MAX = 240;

    const reduceMotion =
        window.matchMedia &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    // 系统开启"减少动态"，或浏览器不支持 IntersectionObserver：不施加隐藏态，内容保持可见
    if (reduceMotion || !("IntersectionObserver" in window)) {
        // 仍暴露幂等入口，供动态渲染方调用（此时内容本就可见，无需处理）
        window.__revealInit = function () {};
        return;
    }

    let observer = null;
    let ready = false;
    const pending = [];

    function isLocked(target) {
        return target.getAttribute("data-revealed") === "1";
    }

    function reveal(target) {
        // 单向锁定：只从隐藏变为显示一次
        if (isLocked(target)) return;

        const index = parseInt(target.getAttribute("data-reveal-index") || "0", 10);
        const delay = Math.min(index * STAGGER_STEP, STAGGER_MAX);

        if (delay > 0) {
            // 错峰：延迟过渡开始时间；播完即清除，避免影响卡片的 :hover 过渡
            target.style.transitionDelay = delay + "ms";
            window.setTimeout(function () {
                target.style.transitionDelay = "";
            }, delay + 900);
        }

        target.setAttribute("data-revealed", "1");
        target.classList.add("is-visible");
    }

    function attach(target, index) {
        // .reveal 类即"已登记"标记，避免重复处理；已锁定的元素也不再处理
        if (!target || target.classList.contains("reveal")) return;
        if (isLocked(target)) return;

        target.classList.add("reveal"); // 施加隐藏态（此刻仍被加载层遮挡）
        target.setAttribute("data-reveal-index", String(index)); // 错峰序号
        if (ready && observer) {
            observer.observe(target);
        } else {
            pending.push(target);
        }
    }

    function scan() {
        const nodes = document.querySelectorAll(REVEAL_SELECTOR);
        Array.prototype.forEach.call(nodes, function (target, index) {
            attach(target, index);
        });
    }

    // 进入视口 → 单向显现并立即停止观察；离开视口不做任何回退
    try {
        observer = new IntersectionObserver(function (entries) {
            entries.forEach(function (entry) {
                if (!entry.isIntersecting) return;
                reveal(entry.target);
                observer.unobserve(entry.target);
            });
        }, { threshold: REVEAL_THRESHOLD, rootMargin: ROOT_MARGIN });
    } catch (error) {
        // 观察器构造失败：放弃动画，内容保持可见
        return;
    }

    // 先给已存在的区块施加隐藏态，避免加载层消失瞬间先"闪"出最终画面
    scan();

    // 捕获动态渲染进 #pageBody / #workGrid 等容器的区块（合并高频变更）
    let scanTimer = 0;
    const mutation = new MutationObserver(function () {
        if (scanTimer) return;
        scanTimer = window.setTimeout(function () {
            scanTimer = 0;
            scan();
        }, 50);
    });
    mutation.observe(document.body, { childList: true, subtree: true });

    // 强制显示当前视口内尚未显现的卡片（移动端 WebView 兜底）
    function forceRevealInView() {
        const vh = window.innerHeight || document.documentElement.clientHeight || 0;
        if (!vh) return;

        const nodes = document.querySelectorAll(REVEAL_SELECTOR);
        Array.prototype.forEach.call(nodes, function (target) {
            if (isLocked(target)) return;
            if (!target.classList.contains("reveal")) return;
            const rect = target.getBoundingClientRect();
            // 顶部已进入视口、底部尚未完全滚出，即视为当前可见
            if (rect.top < vh && rect.bottom > 0) {
                reveal(target);
                observer.unobserve(target);
            }
        });
    }

    // 加载层结束后放行观察，并立即放行视口内的元素
    function start() {
        if (ready) return; // 幂等：防止被多次调用重复观察
        ready = true;
        pending.forEach(function (target) {
            observer.observe(target);
        });
        pending.length = 0;
        scan();
        forceRevealInView();
    }

    // 幂等、可重复调用的初始化入口：动态渲染 / 筛选 / 分页后调用，确保新节点被观察
    window.__revealInit = function () {
        scan();
        if (ready) forceRevealInView();
    };

    // 移动端 WebView 兜底：多个时机检查视口内未显示卡片并强制显示
    function bindFallbacks() {
        if (document.readyState === "loading") {
            document.addEventListener("DOMContentLoaded", forceRevealInView);
        }
        window.addEventListener("load", forceRevealInView);
        window.addEventListener("pageshow", forceRevealInView);
        document.addEventListener("visibilitychange", function () {
            if (document.visibilityState === "visible") forceRevealInView();
        });
        document.addEventListener("touchend", forceRevealInView, { passive: true });
    }

    bindFallbacks();

    if (typeof window.__pageLoaderOnFinish === "function") {
        window.__pageLoaderOnFinish(start);
    } else {
        start();
    }
})();