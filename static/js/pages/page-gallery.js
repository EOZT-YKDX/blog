/**
 * 网络相册页渲染
 * 数据来自 data/gallery.json：首屏文案
 * 图片列表来自同源代理 /api/imgbed/list，一次性返回 /album 目录树下的全部图片。
 * Token 只留在服务端，前端全程不接触。
 */

(function () {
    "use strict";

    const App = window.PageApp;
    if (!App) return;

    const create = App.create;

    const LIST_API = "/api/imgbed/list";
    const IMGBED_ORIGIN = "https://fileassets.us.ci";

    // 复制文本：优先走剪贴板 API，非安全上下文下用临时文本域兜底
    function copyText(text, button) {
        const done = function () {
            const original = button.textContent;
            button.textContent = "已复制";
            window.setTimeout(function () {
                button.textContent = original;
            }, 1500);
        };

        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(done, function () {
                fallbackCopy(text, done);
            });
            return;
        }

        fallbackCopy(text, done);
    }

    function fallbackCopy(text, done) {
        const area = document.createElement("textarea");
        area.value = text;
        area.setAttribute("readonly", "");
        area.style.position = "fixed";
        area.style.opacity = "0";
        document.body.appendChild(area);
        area.select();

        try {
            document.execCommand("copy");
            done();
        } catch (error) {
            console.error("复制失败：", error);
        }

        document.body.removeChild(area);
    }

    // 单张图片卡片：懒加载 + 子目录标识 + 悬停复制按钮
    function buildItem(item) {
        const figure = create("figure", "gallery-item");

        const image = create("img", "gallery-image");
        // 先声明懒加载属性，再赋值 src，确保浏览器在触发加载前就感知到 lazy 标记
        image.loading = "lazy"; // 懒加载：滚动到视口附近才请求
        image.decoding = "async";
        image.alt = item.name || "相册图片";
        image.src = item.url;

        // 子目录标识（如 night-market），方便区分不同分组的内容
        if (item.path) {
            const pathTag = create("span", "gallery-path", item.path);
            figure.appendChild(pathTag);
        }

        const actions = create("div", "gallery-actions");
        const copyBtn = create("button", "gallery-copy", "复制链接");
        copyBtn.type = "button";
        copyBtn.addEventListener("click", function () {
            copyText(item.url, copyBtn);
        });
        actions.appendChild(copyBtn);

        figure.appendChild(image);
        figure.appendChild(actions);
        return figure;
    }

    App.register("gallery", function renderGallery(gallery) {
        if (!gallery || !App.pageBody) return;

        App.renderHead(gallery);

        App.pageBody.innerHTML = "";

        const block = create("section", "page-block page-block-single");
        const body = create("div", "block-body");

        const grid = create("div", "gallery-grid");
        body.appendChild(grid);

        const message = create("p", "gallery-message");
        message.setAttribute("role", "status");
        message.setAttribute("aria-live", "polite");
        message.textContent = "加载中…";
        body.appendChild(message);

        block.appendChild(body);
        App.pageBody.appendChild(block);

        // 一次性拉取全部图片，不再分页
        fetch(LIST_API, { cache: "no-store" })
            .then(function (response) {
                // 1) 先看 HTTP 状态：404/500 或 SPA 回退的 200 首页 HTML 都要提前识别
                if (!response.ok) {
                    throw new Error("相册接口返回 HTTP " + response.status);
                }

                const contentType = response.headers.get("Content-Type") || "";
                // 2) 校验响应类型，避免把首页 HTML 当 JSON 解析后静默失败
                if (contentType.indexOf("application/json") === -1) {
                    throw new Error(
                        "相册接口返回的不是 JSON（Content-Type: " +
                        (contentType || "无") +
                        "），可能是 Functions 未部署或路由被 SPA 回退覆盖"
                    );
                }

                return response.json();
            })
            .then(function (data) {
                if (!data || data.ok !== true) {
                    throw new Error((data && data.error) || "相册加载失败。");
                }

                // 兼容后端 items 与上游 files 两种字段名
                const items = data.items || data.files || [];
                if (items.length === 0) {
                    message.textContent = "相册里还没有图片。";
                    return;
                }

                const fragment = document.createDocumentFragment();
                items.forEach(function (item) {
                    if (!item) return;

                    // 3) 拼真实直链：优先取后端返回的完整 url，否则用图床域名 + src/path 兜底
                    const url =
                        item.url ||
                        IMGBED_ORIGIN +
                            (item.src || item.path || "");

                    if (!url || url === IMGBED_ORIGIN) return;

                    fragment.appendChild(
                        buildItem({
                            name: item.name,
                            path: item.path,
                            url: url
                        })
                    );
                });

                if (!fragment.hasChildNodes()) {
                    message.textContent = "相册里还没有可显示的图片。";
                    return;
                }

                grid.appendChild(fragment);
                message.textContent = "";
            })
            .catch(function (error) {
                console.error(
                    "[gallery] 网络相册图片加载失败：",
                    error && error.message ? error.message : error
                );
                message.textContent = "图片加载失败，请稍后重试。";
                message.classList.add("gallery-message-error");
            });
    });
})();