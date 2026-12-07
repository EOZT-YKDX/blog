/**
 * 归档页渲染
 * 数据来自 data/archive.json：按年份分组、左右交替的中心对称时间线
 * 结构：年份节点 .timeline-year-item > .timeline-year-node
 *       记录节点 .timeline-item.left/right > a.timeline-card + span.timeline-dot
 * 交互：点击 .timeline-card 弹出 #reading-modal 阅读层
 */

(function () {
    "use strict";

    const App = window.PageApp;
    if (!App) return;

    const create = App.create;

    // ========== 常量 ==========
    const DAY_MS = 24 * 60 * 60 * 1000;

    const MARGIN_BASE = 26;       // 卡片基础 margin-top（同日/近 1 天）—— 40 → 26，收紧但仍留呼吸感
    const MARGIN_EXTRA_MAX = 80;  // 天数差带来的最大附加量 —— 150 → 80，压住长间隔的松散感
    const MARGIN_PER_DAY = 1;     // 每差一天增加的像素 —— 10 → 1，放缓增长斜率
    const MARGIN_FIRST = 18;      // 每年第一条的固定 margin-top —— 16 → 18，微调保证年份节点清晰

    // ========== 阅读模态框 ==========
    const modal = document.getElementById("reading-modal");
    const modalDate = document.getElementById("reading-modal-date");
    const modalTitle = document.getElementById("reading-modal-title");
    const modalBody = document.getElementById("reading-modal-body");

    let modalBound = false; // 防止重复绑定关闭事件

    // 打开阅读层：注入内容 + 触发动画
    function openReading(date, title, content) {
        if (!modal) return;

        if (modalDate) modalDate.textContent = date || "";
        if (modalTitle) modalTitle.textContent = title || "";

        if (modalBody) {
            if (!content || content.trim() === "") {
                // 无正文：注入占位提示
                modalBody.innerHTML = '<p class="empty-content-tip">目前站长还没有写出完整文章，敬请期待</p>';
            } else {
                // 有正文：注入完整内容（支持 HTML）
                modalBody.innerHTML = content;
            }
        }

        // 移除 hidden、添加 active 触发 CSS 动画
        modal.classList.remove("hidden");
        modal.classList.add("active");
        modal.setAttribute("aria-hidden", "false");

        // 锁定背景滚动
        document.body.style.overflow = "hidden";
    }

    // 关闭阅读层
    function closeReading() {
        if (!modal) return;

        modal.classList.remove("active");
        modal.classList.add("hidden");
        modal.setAttribute("aria-hidden", "true");

        // 解除背景滚动限制
        document.body.style.overflow = "";
    }

    // 绑定关闭入口：遮罩 / 关闭按钮 / Esc
    function initReadingModal() {
        if (!modal || modalBound) return;
        modalBound = true;

        // 点击遮罩（data-close-modal）或关闭按钮关闭
        modal.addEventListener("click", function (e) {
            if (e.target.closest("[data-close-modal]")) {
                closeReading();
            }
        });

        // Esc 关闭
        document.addEventListener("keydown", function (e) {
            if ((e.key === "Escape" || e.keyCode === 27) && modal.classList.contains("active")) {
                closeReading();
            }
        });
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

    // 单条记录节点（<a> 包裹内容 + 中间圆点）
    function createRecord(record, marginTop, side) {
        const item = create("div", "timeline-item " + side);
        item.style.marginTop = marginTop + "px";

        // 卡片主体
        const card = create("a", "timeline-card");
        card.href = record.url || "#";

        // 把数据挂到卡片上，供点击时读取
        card.dataset.date = record.date || "";
        card.dataset.title = record.title || "";
        card.dataset.desc = record.desc || "";
        card.dataset.content = record.content || "";

        card.appendChild(create("span", "timeline-card-date", record.date || ""));
        card.appendChild(create("span", "timeline-card-title", record.title || ""));
        if (record.desc) {
            card.appendChild(create("span", "timeline-card-meta", record.desc));
        }

        // 中间圆点（绝对定位，不参与 flex 布局）
        item.appendChild(card);
        item.appendChild(create("span", "timeline-dot"));
        return item;
    }

    // ========== 渲染 ==========
    App.register("archive", function renderArchive(archive) {
        if (!archive || !App.pageBody) return;

        App.renderHead(archive);

        // 绑定一次模态框关闭逻辑
        initReadingModal();

        // 时间线容器放在单列区块内
        const block = create("section", "page-block page-block-single");
        const body = create("div", "block-body");
        const timeline = create("div", "timeline");
        timeline.id = "archive-timeline";
        body.appendChild(timeline);
        block.appendChild(body);

        App.pageBody.innerHTML = "";
        App.pageBody.appendChild(block);

        // 点击卡片打开阅读层（事件委托，一次绑定即可覆盖所有卡片）
        timeline.addEventListener("click", function (e) {
            const card = e.target.closest(".timeline-card");
            if (!card) return;

            e.preventDefault(); // 阻止 <a> 默认跳转

            openReading(card.dataset.date, card.dataset.title, card.dataset.content);
        });

        // 按日期降序（最新在前），不改动原数据
        const items = (archive.items || []).slice().sort(function (a, b) {
            return toTimestamp(b.date) - toTimestamp(a.date);
        });

        // 无数据：给出空状态提示
        if (!items.length) {
            timeline.appendChild(create("p", "archive-empty", "暂无归档"));
            return;
        }

        let currentYear = null; // 当前遍历到的年份
        let prevTime = null;    // 上一条记录的日期时间戳（用于算天数差）
        let isRight = true;     // 左右交替索引：true -> .right，false -> .left

        items.forEach(function (record) {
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
                // 每年第一条：紧贴年份标签，间距小于常规卡片间距，突出「年份 → 首篇」的归属关系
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
    });
})();