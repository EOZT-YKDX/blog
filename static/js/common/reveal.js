/**
 * 淡入上移（滚动进入视口时触发）
 * 渐进增强：隐藏态 .reveal 只由本脚本施加，脚本未执行或出错时内容保持可见。
 * 用 IntersectionObserver 在元素进入视口时加 .is-visible、退出时移除，恢复原样等待下次激活；
 * MutationObserver 捕获动态渲染的正文区块；系统开启"减少动态"或浏览器不支持时直接显示最终态。
 */

(function () {
    "use strict";

    // 参与淡入上移的元素：首页作品/技术栈区块、内页正文区块，以及归档时间线卡片（逐条入场）
    const REVEAL_SELECTOR = ".stack-strip, .work, .page-block:not(.timeline-block), .timeline-item:not(.skel-item)";

    // 元素进入视口达到该比例后触发
    const REVEAL_THRESHOLD = 0.1;

    const reduceMotion =
        window.matchMedia &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    // 系统开启"减少动态"，或浏览器不支持 IntersectionObserver：不施加隐藏态，内容保持可见
    if (reduceMotion || !("IntersectionObserver" in window)) {
        return;
    }

    let observer = null;
    let ready = false;
    const pending = [];

    function attach(target) {
        // .reveal 类本身即"已登记"标记，避免重复处理
        if (!target || target.classList.contains("reveal")) return;

        target.classList.add("reveal"); // 施加隐藏态（此刻仍被加载层遮挡，用户看不到）
        if (ready) {
            observer.observe(target);
        } else {
            pending.push(target);
        }
    }

    function scan() {
        Array.prototype.forEach.call(
            document.querySelectorAll(REVEAL_SELECTOR),
            attach
        );
    }

    try {
        observer = new IntersectionObserver(function (entries) {
            entries.forEach(function (entry) {
                if (entry.isIntersecting) {
                    entry.target.classList.add("is-visible");
                } else {
                    // 退出视口：恢复隐藏态，等待下一次进入时重新激活
                    entry.target.classList.remove("is-visible");
                }
            });
        }, { threshold: REVEAL_THRESHOLD });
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

    // 加载层结束后再放行观察：首屏内的元素在加载层淡出后播放入场，
    // 而不是在加载层遮挡期间悄悄完成
    function start() {
        ready = true;
        pending.forEach(function (target) {
            observer.observe(target);
        });
        pending.length = 0;
        scan();
    }

    if (typeof window.__pageLoaderOnFinish === "function") {
        window.__pageLoaderOnFinish(start);
    } else {
        start();
    }
})();