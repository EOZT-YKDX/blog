/**
 * 扫光骨架屏（Skeleton shimmer）——渐进增强
 * 骨架占位仅由本脚本施加：脚本未执行、出错或系统开启「减少动态」时，
 * 不施加任何隐藏态，真实内容照常渲染、直接显示最终状态。
 *
 * 对外暴露 window.Skeleton：
 *   supported  是否支持（减少动态或环境异常时为 false，调用方据此跳过骨架）
 *   shine(el)  在容器上开启扫光层（添加 .skeleton 类）
 *   block(cls) 创建一个灰色占位块（可附带形状类）
 *   clear(el)  移除容器上的扫光层与内部所有占位块
 */

(function () {
    "use strict";

    // 系统开启「减少动态」：直接跳过骨架，显示最终状态
    const reduceMotion =
        window.matchMedia &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const supported = !reduceMotion;

    window.Skeleton = {
        supported: supported,

        // 在容器上开启扫光层：整个骨架盖一层半透明光，从左往右匀速扫过
        shine: function (container) {
            if (!supported) return container;
            container.classList.add("skeleton");
            return container;
        },

        // 创建一个灰色占位块；className 决定其形状（如 "skel-block-photo"）
        block: function (className) {
            const el = document.createElement("div");
            el.className = className ? "skel-block " + className : "skel-block";
            return el;
        },

        // 移除容器上的扫光层与内部所有占位块
        clear: function (container) {
            container.classList.remove("skeleton");
            const nodes = container.querySelectorAll(".skel-block, .skel-item");
            for (let i = 0; i < nodes.length; i++) {
                nodes[i].remove();
            }
        }
    };
})();