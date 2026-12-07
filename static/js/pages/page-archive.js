/**
 * 归档页渲染
 * 页面加载时通过 fetch 请求 data/archive.json 动态获取归档列表，
 * 按年份分组、左右交替渲染中心对称时间线。
 *
 * 结构：
 *   年份节点 .timeline-year-item > .timeline-year-node
 *   记录节点 .timeline-item.left/right > .timeline-card + span.timeline-dot
 *   卡片内部 .card-header（日期/标题/简述，默认可见）
 *             + .card-body（正文区域，默认隐藏）
 *
 * 数据流程：
 *   1. 初始化：fetch data/archive.json -> 数据返回前显示「正在加载归档数据...」
 *             -> 请求失败或列表为空显示「暂时还没有任何归档记录」
 *   2. 展开：点击卡片按需 fetch 该条的 url（GitHub Raw 的 Markdown/纯文本），
 *            用 arrayBuffer + TextDecoder 解码，再用轻量正则解析为基础 HTML
 *             -> 失败显示「文章加载失败，请稍后再试」
 */

(function () {
    "use strict";

    const App = window.PageApp;
    if (!App) return;

    const create = App.create;

    // ========== 常量 ==========
    const DAY_MS = 24 * 60 * 60 * 1000;

    const MARGIN_BASE = 26;       // 卡片基础 margin-top（同日/近 1 天）
    const MARGIN_EXTRA_MAX = 80;  // 天数差带来的最大附加量
    const MARGIN_PER_DAY = 1;     // 每差一天增加的像素
    const MARGIN_FIRST = 18;      // 每年第一条的固定 margin-top

    // 归档数据地址（相对站点根，与其它页面 data/*.json 保持一致）
    const DATA_URL = "./data/archive.json";

    // 列表级提示文案
    const LIST_LOADING = "正在加载归档数据...";
    const LIST_EMPTY   = "暂时还没有任何归档记录";

    // 卡片正文区域的三种提示文案（集中管理，便于后续统一调整）
    const TIP_EMPTY   = '<p class="empty-tip">目前站长还没留下完整文章，敬请期待</p>';
    const TIP_LOADING = '<p class="loading-tip">加载中...</p>';
    const TIP_ERROR   = '<p class="error-tip">文章加载失败，请稍后再试</p>';

    // ========== 正文加载 ==========

    // 判断 url 是否为「真实链接」：非空、且不是占位符 "#"
    function isRealUrl(url) {
        return !!url && url.trim() !== "#";
    }

    // 判断 url 是否指向 Markdown 文件（.md / .markdown）
    function isMarkdownUrl(url) {
        return /\.(md|markdown)([?#].*)?$/i.test(url);
    }

    // 转义 HTML 特殊字符，防止文章内容注入标签
    function escapeHtml(str) {
        return String(str)
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#39;");
    }

    // 请求目标资源：用 arrayBuffer + TextDecoder 解码，确保 UTF-8 不乱码。
    // 状态码非 2xx 时抛错，交由调用方走「加载失败」分支。
    function fetchText(url) {
        return fetch(url)
            .then(function (res) {
                if (!res.ok) throw new Error("HTTP " + res.status);
                return res.arrayBuffer();
            })
            .then(function (buf) {
                return new TextDecoder("utf-8").decode(buf);
            });
    }

    // 行内 Markdown 语法：**加粗**、*斜体*、`行内代码`（先转义，避免注入）
    function inlineMarkdown(text) {
        return escapeHtml(text)
            .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
            .replace(/\*([^*]+)\*/g, "<em>$1</em>")
            .replace(/`([^`]+)`/g, "<code>$1</code>");
    }

    // 将基础 Markdown 转换为 HTML（轻量正则实现，未引入 marked.js）。
    // 规则：# -> <h2>、## -> <h3>…（正文标题从 h2 起，h1 留给页面标题）
    //       **加粗** -> <strong>，换行统一替换为 <br>
    function markdownToHtml(md) {
        // 先剥离开头的 YAML Frontmatter（--- 包裹的元信息），避免被当成正文渲染
        const text = String(md)
            .replace(/^\uFEFF/, "")                     // 去掉可能的 BOM
            .replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "");

        const lines = text.replace(/\r\n?/g, "\n").split("\n");
        const out = [];

        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];

            const heading = line.match(/^(#{1,6})\s+(.+)$/);
            if (heading) {
                const level = Math.min(heading[1].length + 1, 6);
                out.push("<h" + level + ">" + inlineMarkdown(heading[2]) + "</h" + level + ">");
            } else {
                out.push(inlineMarkdown(line));
            }
        }

        return out.join("<br>");
    }

    // 纯文本内容：转义后把换行替换为 <br>，按行安全渲染
    function textToHtml(text) {
        return "<p class=\"plain-text\">"
            + escapeHtml(text).replace(/\r\n?/g, "\n").replace(/\n/g, "<br>")
            + "</p>";
    }

    // 根据 url 类型分派渲染：.md -> Markdown 解析；其余按纯文本处理
    function renderArticle(url, text) {
        return isMarkdownUrl(url) ? markdownToHtml(text) : textToHtml(text);
    }

    // 展开卡片时按需加载正文（带缓存：已加载过不再重复请求）
    function loadBody(card) {
        const body = card.querySelector(".card-body");
        if (!body) return;

        // 缓存命中：内容已在上一次加载进 DOM，直接复用，不再发请求。
        // 加载中：防止快速连续点击触发重复请求（防抖）。
        if (card.dataset.loaded === "1" || card.dataset.loading === "1") return;

        const url = card.dataset.url || "";

        // 无真实链接：直接替换为占位提示，无需请求
        if (!isRealUrl(url)) {
            body.innerHTML = TIP_EMPTY;
            card.dataset.loaded = "1";
            return;
        }

        // 有真实链接：先显示「加载中」，再异步请求 -> 解析 -> 渲染
        body.innerHTML = TIP_LOADING;
        card.dataset.loading = "1";

        fetchText(url)
            .then(function (text) {
                body.innerHTML = renderArticle(url, text);
                card.dataset.loaded = "1";
            })
            .catch(function () {
                // 网络错误 / 404 / 跨域等，统一提示加载失败；
                // 不标记为已加载，下次展开时可重试
                body.innerHTML = TIP_ERROR;
            })
            .finally(function () {
                delete card.dataset.loading;
            });
    }

    // 展开 / 收起卡片正文
    function toggleCard(card) {
        // classList.toggle 返回「类名是否仍存在」：true => 刚展开，false => 刚收起
        const expanded = card.classList.toggle("expanded");
        card.setAttribute("aria-expanded", String(expanded));

        // 仅在展开时触发加载；收起时无需重新请求
        if (expanded) {
            loadBody(card);
        }
    }

    // 解析 YYYY/MM/DD 为时间戳；用 UTC 避免夏令时导致一天出现 23/25 小时偏差
    function toTimestamp(dateStr) {
        const parts = dateStr.split("/").map(Number);
        return Date.UTC(parts[0], parts[1] - 1, parts[2]);
    }

    // ========== DOM 构建 ==========

    // 年份节点
    function createYearNode(year) {
        const yearItem = create("div", "timeline-year-item");
        yearItem.appendChild(create("span", "timeline-year-node", year));
        return yearItem;
    }

    // 单条记录节点（卡片 + 中间圆点）
    function createRecord(record, marginTop, side) {
        const item = create("div", "timeline-item " + side);
        item.style.marginTop = marginTop + "px";

        // 卡片主体：可点击展开/收起，不再是 <a> 链接
        const card = create("div", "timeline-card");
        card.setAttribute("role", "button");
        card.setAttribute("tabindex", "0");
        card.setAttribute("aria-expanded", "false");
        // 把正文地址挂在 data-url 上，展开时按需加载
        card.dataset.url = record.url || "#";

        // 头部：日期 / 标题 / 简述，默认始终可见
        const header = create("div", "card-header");
        header.appendChild(create("span", "timeline-date", record.date || ""));
        header.appendChild(create("p", "timeline-title", record.title || ""));
        header.appendChild(create("p", "timeline-desc", record.desc || ""));
        card.appendChild(header);

        // 正文区域：默认隐藏（由 CSS 控制），展开时才按需填充内容
        const body = create("div", "card-body");
        card.appendChild(body);

        // 中间圆点（绝对定位，不参与 flex 布局）
        item.appendChild(card);
        item.appendChild(create("span", "timeline-dot"));
        return item;
    }

    // ========== 渲染 ==========

    // 渲染时间线列表（复用之前的算法：年份节点 / 左右交替 / 动态间距）
    function renderTimeline(items) {
        if (!App.pageBody) return;

        // 时间线容器放在单列区块内
        const block = create("section", "page-block page-block-single");
        const body = create("div", "block-body");
        const timeline = create("div", "timeline");
        timeline.id = "archive-timeline";
        body.appendChild(timeline);
        block.appendChild(body);

        App.pageBody.innerHTML = "";
        App.pageBody.appendChild(block);

        // 点击卡片原地展开/收起正文（事件委托，一次绑定覆盖所有卡片）
        timeline.addEventListener("click", function (e) {
            const card = e.target.closest(".timeline-card");
            if (!card) return;
            toggleCard(card);
        });

        // 键盘可达：Enter / Space 触发展开收起
        timeline.addEventListener("keydown", function (e) {
            if (e.key !== "Enter" && e.key !== " ") return;

            const card = e.target.closest(".timeline-card");
            if (!card) return;

            e.preventDefault(); // 阻止空格滚动页面
            toggleCard(card);
        });

        // 按日期降序（最新在前），不改动原数据
        const sorted = items.slice().sort(function (a, b) {
            return toTimestamp(b.date) - toTimestamp(a.date);
        });

        let currentYear = null; // 当前遍历到的年份
        let prevTime = null;    // 上一条记录的日期时间戳（用于算天数差）
        let isRight = true;     // 左右交替索引：true -> .right，false -> .left

        sorted.forEach(function (record) {
            const time = toTimestamp(record.date);
            const year = record.date.slice(0, 4); // 取 YYYY

            // 年份变化：插入年份节点，重置左右交替与前置时间戳
            if (year !== currentYear) {
                timeline.appendChild(createYearNode(year));
                currentYear = year;
                isRight = true;   // 每年第一条固定为 .right
                prevTime = null;  // 重置前置时间戳，第一条不参与天数差计算
            }

            // 计算 margin-top
            let marginTop;
            if (prevTime === null) {
                // 每年第一条：紧贴年份标签，间距小于常规卡片间距
                marginTop = MARGIN_FIRST;
            } else {
                // 间距随天数差线性增长：基础 26px + 每天 1px，附加量封顶 80px
                const dayDiff = Math.max(0, Math.round((prevTime - time) / DAY_MS));
                const extra = Math.min(dayDiff * MARGIN_PER_DAY, MARGIN_EXTRA_MAX);
                marginTop = MARGIN_BASE + extra;
            }

            timeline.appendChild(createRecord(record, marginTop, isRight ? "right" : "left"));

            prevTime = time;
            isRight = !isRight;
        });
    }

    // 空状态 / 加载失败：正文位置给出统一提示
    function renderEmpty() {
        if (!App.pageBody) return;
        App.pageBody.innerHTML = "";
        App.pageBody.appendChild(create("p", "archive-empty", LIST_EMPTY));
    }

    // 归档页入口：自己 fetch 归档数据，渲染前显示加载提示
    App.register("archive", function renderArchive() {
        if (!App.pageBody) return;

        // 数据返回前：先显示加载提示
        App.pageBody.innerHTML = "";
        App.pageBody.appendChild(create("p", "loading-tip", LIST_LOADING));

        fetchText(DATA_URL)
            .then(JSON.parse)
            .then(function (data) {
                const archive = data && data.archive;
                const items = (archive && archive.items) || [];

                // 请求成功但列表为空：同样按「暂无归档」处理
                if (!items.length) {
                    renderEmpty();
                    return;
                }

                App.renderHead(archive);
                renderTimeline(items);
            })
            .catch(function () {
                // 请求失败（网络错误 / 404 / JSON 解析失败）统一提示暂无归档
                renderEmpty();
            });
    });
})();