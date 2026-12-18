/**
 * 圣诞树管理后台逻辑
 * 访问控制：Cloudflare Access（网络层）+ X-Admin-Password 口令（/api/admin/_middleware.js）
 * 数据来源：博客代理接口 /api/admin/christmas/*（服务端注入 X-Admin-Key，前端不接触密钥）
 * 所有用户内容均通过 textContent 渲染，防止存储型 XSS
 */
(function () {
    "use strict";

    var API = "/api/admin/christmas";

    // 圣诞树项目公开站点根（用于拼接分享链接），非密钥；需与圣诞树项目实际域名一致
    var CHRISTMAS_SITE_BASE = "https://christmas-message.ykdx.us.ci";

    // 列表客户端分页：每次渲染多少棵，点「加载更多」继续
    var PAGE_SIZE = 20;
    var allTrees = [];
    var visibleCount = 0;
    var currentSlug = null;

    // ---- 资源白名单（与圣诞树项目 static/js/common/christmas-assets.js 保持一致）----
    var TREE_TYPES = [
        { key: "snow", name: "雪白" },
        { key: "aurora", name: "极光" },
        { key: "candy", name: "糖果" },
        { key: "forest", name: "森林" },
        { key: "gold", name: "金色" },
        { key: "ice", name: "冰霜" },
        { key: "lavender", name: "薰衣草" },
        { key: "midnight", name: "午夜" },
        { key: "mint", name: "薄荷" },
        { key: "nordic", name: "北欧" },
        { key: "rainbow", name: "彩虹" },
        { key: "retro", name: "复古" },
        { key: "rose", name: "玫瑰" },
        { key: "sakura", name: "樱花" },
        { key: "shortcake", name: "草莓蛋糕" },
        { key: "velvet", name: "天鹅绒" }
    ];

    var TOPPERS = [
        { key: "star", name: "星星" },
        { key: "angel", name: "天使" },
        { key: "bell", name: "铃铛" },
        { key: "bow", name: "蝴蝶结" },
        { key: "crown", name: "皇冠" },
        { key: "globe", name: "雪花球" },
        { key: "heart", name: "爱心" },
        { key: "moon", name: "月亮" },
        { key: "northstar", name: "北极星" },
        { key: "poinsettia", name: "一品红" },
        { key: "santa-hat", name: "圣诞帽" },
        { key: "snowflake", name: "雪花" }
    ];

    var BACKGROUNDS = [
        { key: "snow-village", name: "雪村" },
        { key: "fireplace", name: "壁炉" },
        { key: "gingerbread", name: "姜饼" },
        { key: "midnight-gold", name: "午夜金" },
        { key: "aurora-globe", name: "极光球" },
        { key: "nutcracker-theatre", name: "胡桃夹子剧院" }
    ];

    var ORNAMENTS = [
        { key: "red-bauble", name: "红色球球" },
        { key: "blue-bauble", name: "蓝色球球" },
        { key: "bell", name: "铃铛" },
        { key: "candy-cane", name: "拐杖糖" },
        { key: "snowflake", name: "雪花" },
        { key: "gingerbread", name: "姜饼人" },
        { key: "snowman", name: "雪人" },
        { key: "santa", name: "圣诞老人" },
        { key: "reindeer", name: "驯鹿" },
        { key: "penguin", name: "企鹅" },
        { key: "stocking", name: "圣诞袜" },
        { key: "gift", name: "礼物盒" },
        { key: "envelope", name: "信封" },
        { key: "mittens", name: "手套" },
        { key: "bow", name: "蝴蝶结" },
        { key: "holly", name: "冬青" },
        { key: "pinecone", name: "松果" },
        { key: "house", name: "姜饼屋" },
        { key: "cocoa", name: "热可可" },
        { key: "horse", name: "摇马" }
    ];

    // ---- DOM ----
    var listEl = document.getElementById("list");
    var statusEl = document.getElementById("status");
    var searchInput = document.getElementById("searchInput");
    var refreshBtn = document.getElementById("refreshBtn");
    var drawerEl = document.getElementById("drawer");
    var drawerMask = document.getElementById("drawerMask");
    var drawerBody = document.getElementById("drawerBody");
    var toastEl = document.getElementById("toast");

    var unlockOverlay = document.getElementById("unlockOverlay");
    var unlockForm = document.getElementById("unlockForm");
    var unlockInput = document.getElementById("unlockPassword");
    var unlockError = document.getElementById("unlockError");

    // 访问口令持久化暂存（localStorage，浏览器重开仍有效，免每次重复输入）；与评论审核后台共用同一把
    var PASSWORD_KEY = "ykdx_admin_password";

    function getPassword() {
        try { return localStorage.getItem(PASSWORD_KEY) || ""; } catch (e) { return ""; }
    }
    function setPassword(value) {
        try { localStorage.setItem(PASSWORD_KEY, value); } catch (e) {}
    }
    function clearPassword() {
        try { localStorage.removeItem(PASSWORD_KEY); } catch (e) {}
    }
    // 与代理中间件约定：所有请求带上访问口令
    function authHeaders() {
        var p = getPassword();
        return p ? { "X-Admin-Password": p } : {};
    }

    // ---- 工具 ----
    function $(id) { return document.getElementById(id); }

    function el(tag, className, text) {
        var node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined && text !== null) node.textContent = text;
        return node;
    }

    function clear(node) {
        while (node.firstChild) {
            node.removeChild(node.firstChild);
        }
    }

    function actionButton(text, cls, onClick) {
        var btn = el("button", "admin-btn" + (cls ? " " + cls : ""), text);
        btn.type = "button";
        btn.addEventListener("click", onClick);
        return btn;
    }

    function mapName(list, key) {
        for (var i = 0; i < list.length; i++) {
            if (list[i].key === key) return list[i].name;
        }
        return key || "未设置";
    }

    function formatDate(value) {
        if (!value) return "";
        var d = new Date(value);
        if (isNaN(d.getTime())) return String(value);
        var pad = function (n) { return n < 10 ? "0" + n : String(n); };
        return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) +
            " " + pad(d.getHours()) + ":" + pad(d.getMinutes());
    }

    function setStatus(text, isError) {
        statusEl.textContent = text || "";
        statusEl.classList.toggle("is-error", !!isError);
    }

    var toastTimer = null;
    function showToast(msg, type) {
        toastEl.textContent = msg;
        toastEl.classList.toggle("is-error", type === "error");
        toastEl.classList.toggle("is-success", type === "success");
        toastEl.hidden = false;
        if (toastTimer) clearTimeout(toastTimer);
        toastTimer = setTimeout(function () { toastEl.hidden = true; }, 2600);
    }

    function showUnlock() {
        unlockOverlay.classList.add("is-show");
        if (unlockInput) unlockInput.focus();
    }
    function hideUnlock() {
        unlockOverlay.classList.remove("is-show");
        if (unlockInput) unlockInput.value = "";
    }

    // ---- 请求封装 ----
    function request(path, options) {
        options = options || {};
        options.headers = Object.assign({}, authHeaders(), options.headers || {});
        options.cache = "no-store";
        return fetch(API + path, options)
            .then(function (response) {
                return response.json()
                    .catch(function () { return {}; })
                    .then(function (data) {
                        if (response.status === 401) {
                            clearPassword();
                            showUnlock();
                        }
                        return { status: response.status, data: data };
                    });
            });
    }

    // ---- 列表 ----
    function renderTreeCard(tree) {
        var card = el("article", "tree-card");

        var head = el("div", "tree-card__head");
        head.appendChild(el("span", "tree-card__title", tree.title || "未命名"));
        head.appendChild(el("span", "tree-card__slug", tree.slug || ""));
        card.appendChild(head);

        var meta = el("div", "tree-card__meta");
        meta.appendChild(el("span", "tag", "树样式 " + mapName(TREE_TYPES, tree.tree_type)));
        meta.appendChild(el("span", "tag", "树顶 " + mapName(TOPPERS, tree.topper_type)));
        meta.appendChild(el("span", "tag", "背景 " + (tree.background_type ? mapName(BACKGROUNDS, tree.background_type) : "无")));
        meta.appendChild(el("span", "tag", "祝福 " + (tree.ornament_count || 0)));
        meta.appendChild(el("span", "tree-card__time", formatDate(tree.created_at)));
        card.appendChild(meta);

        var actions = el("div", "tree-card__actions");
        actions.appendChild(actionButton("管理", "is-primary", function () { openDrawer(tree.slug); }));
        actions.appendChild(actionButton("复制链接", "is-muted", function () { copyShareLink(tree.slug); }));
        actions.appendChild(actionButton("删除", "is-delete", function () { confirmDeleteTree(tree); }));
        card.appendChild(actions);

        return card;
    }

    function renderTrees() {
        clear(listEl);
        if (allTrees.length === 0) {
            listEl.appendChild(el("p", "admin-empty", "暂无圣诞树"));
            setStatus("暂无数据", false);
            return;
        }
        var next = Math.min(visibleCount + PAGE_SIZE, allTrees.length);
        for (var i = visibleCount; i < next; i++) {
            listEl.appendChild(renderTreeCard(allTrees[i]));
        }
        visibleCount = next;
        if (visibleCount < allTrees.length) {
            var moreBtn = actionButton("加载更多（剩余 " + (allTrees.length - visibleCount) + " 棵）", "load-more", renderTrees);
            listEl.appendChild(moreBtn);
        }
        setStatus("已显示 " + visibleCount + " / 共 " + allTrees.length + " 棵树", false);
    }

    function load() {
        setStatus("加载中…", false);
        var q = searchInput.value.trim();
        var path = "/trees" + (q ? "?q=" + encodeURIComponent(q) : "");
        request(path)
            .then(function (result) {
                if (result.status === 401) return;
                if (!result.data || result.data.ok !== true) {
                    var msg = result.data && result.data.error ? result.data.error : "HTTP " + result.status;
                    allTrees = [];
                    renderTrees();
                    setStatus("加载失败：" + msg, true);
                    showToast("加载失败：" + msg, "error");
                    return;
                }
                allTrees = result.data.data || [];
                visibleCount = 0;
                renderTrees();
            })
            .catch(function () {
                allTrees = [];
                renderTrees();
                setStatus("网络异常，请重试", true);
                showToast("网络异常，请重试", "error");
            });
    }

    // ---- 详情抽屉 ----
    function buildOption(value, text) {
        var o = el("option", null, text);
        o.value = value;
        return o;
    }

    function buildSelect(id, options, selected, allowEmpty) {
        var select = el("select", "field__select");
        select.id = id;
        if (allowEmpty) {
            select.appendChild(buildOption("", "无背景"));
        }
        options.forEach(function (opt) {
            select.appendChild(buildOption(opt.key, opt.name));
        });
        select.value = selected || (allowEmpty ? "" : (options[0] && options[0].key));
        return select;
    }

    function buildTextInput(id, value) {
        var input = el("input", "field__input");
        input.id = id;
        input.type = "text";
        input.maxLength = 100;
        input.value = value || "";
        return input;
    }

    function fieldWrap(labelText, control) {
        var f = el("div", "field");
        f.appendChild(el("label", "field__label", labelText));
        f.appendChild(control);
        return f;
    }

    function renderOrnament(o) {
        var item = el("div", "ornament-item");

        var head = el("div", "ornament-item__head");
        head.appendChild(el("span", "ornament-item__nick", o.nickname || "匿名"));
        var hidden = o.status === "hidden";
        var statusEl = el("span", "ornament-item__status", hidden ? "隐藏" : "显示");
        if (hidden) statusEl.classList.add("is-hidden");
        head.appendChild(statusEl);
        item.appendChild(head);

        item.appendChild(el("p", "ornament-item__content", o.message || ""));

        var metaText = "挂件 " + mapName(ORNAMENTS, o.ornament_type) +
            " · 坐标(" + (o.x_percent != null ? o.x_percent : "-") + "%, " +
            (o.y_percent != null ? o.y_percent : "-") + "%)" +
            " · " + formatDate(o.created_at);
        item.appendChild(el("p", "ornament-item__meta", metaText));

        var actions = el("div", "ornament-item__actions");
        actions.appendChild(actionButton(hidden ? "恢复显示" : "隐藏", hidden ? "is-approve" : "is-muted", function () {
            setOrnamentStatus(o.id, hidden ? "visible" : "hidden");
        }));
        actions.appendChild(actionButton("删除", "is-delete", function () { deleteOrnament(o.id); }));
        item.appendChild(actions);

        return item;
    }

    function renderDrawer(tree) {
        clear(drawerBody);

        var head = el("div", "drawer__head");
        var headLeft = el("div");
        headLeft.appendChild(el("h2", "drawer__title", tree.title || "未命名"));
        headLeft.appendChild(el("p", "drawer__sub", "slug：" + (tree.slug || "")));
        head.appendChild(headLeft);
        var closeBtn = actionButton("关闭", "drawer__close", closeDrawer);
        head.appendChild(closeBtn);
        drawerBody.appendChild(head);

        // 编辑配置
        var editSec = el("section", "drawer__section");
        editSec.appendChild(el("h3", "drawer__section-title", "编辑配置"));
        editSec.appendChild(fieldWrap("标题", buildTextInput("treeTitle", tree.title)));
        editSec.appendChild(fieldWrap("树样式", buildSelect("treeType", TREE_TYPES, tree.tree_type)));
        editSec.appendChild(fieldWrap("树顶饰", buildSelect("topperType", TOPPERS, tree.topper_type)));
        editSec.appendChild(fieldWrap("背景", buildSelect("backgroundType", BACKGROUNDS, tree.background_type, true)));
        editSec.appendChild(actionButton("保存修改", "is-approve", function () { saveTree(tree.slug); }));
        drawerBody.appendChild(editSec);

        // 密钥（暗号 + 密码，只读展示，供管理员协助用户找回）
        var keySec = el("section", "drawer__section");
        keySec.appendChild(el("h3", "drawer__section-title", "密钥"));

        var secretInput = buildTextInput("treeSecret", tree.secret_code);
        secretInput.readOnly = true;
        keySec.appendChild(fieldWrap("暗号", secretInput));

        var passwordInput = buildTextInput("treePassword", tree.password_plaintext);
        passwordInput.readOnly = true;
        keySec.appendChild(fieldWrap("密码", passwordInput));

        drawerBody.appendChild(keySec);

        // 祝福列表
        var ornaments = tree.ornaments || [];
        var ornSec = el("section", "drawer__section");
        ornSec.appendChild(el("h3", "drawer__section-title", "祝福（" + ornaments.length + "）"));
        if (ornaments.length === 0) {
            ornSec.appendChild(el("p", "admin-empty", "暂无祝福"));
        } else {
            ornaments.forEach(function (o) { ornSec.appendChild(renderOrnament(o)); });
        }
        drawerBody.appendChild(ornSec);
    }

    function showDrawer() {
        drawerEl.hidden = false;
        drawerMask.hidden = false;
    }

    function closeDrawer() {
        drawerEl.hidden = true;
        drawerMask.hidden = true;
        clear(drawerBody);
        currentSlug = null;
    }

    function openDrawer(slug) {
        currentSlug = slug;
        setStatus("加载详情…", false);
        request("/trees/" + encodeURIComponent(slug))
            .then(function (result) {
                if (result.status === 401) return;
                if (!result.data || result.data.ok !== true) {
                    var msg = result.data && result.data.error ? result.data.error : "HTTP " + result.status;
                    showToast("加载详情失败：" + msg, "error");
                    return;
                }
                renderDrawer(result.data.data);
                showDrawer();
            })
            .catch(function () {
                showToast("网络异常，请重试", "error");
            });
    }

    // ---- 树操作 ----
    function saveTree(slug) {
        var title = $("treeTitle").value.trim();
        var treeType = $("treeType").value;
        var topperType = $("topperType").value;
        var backgroundType = $("backgroundType").value;

        if (!title) {
            showToast("标题不能为空", "error");
            return;
        }

        var body = {
            title: title,
            tree_type: treeType,
            topper_type: topperType,
            background_type: backgroundType
        };

        request("/trees/" + encodeURIComponent(slug), {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body)
        }).then(function (result) {
            if (result.status === 401) return;
            if (!result.data || result.data.ok !== true) {
                var msg = result.data && result.data.error ? result.data.error : "HTTP " + result.status;
                showToast("保存失败：" + msg, "error");
                return;
            }
            showToast("已保存", "success");
            openDrawer(slug);
            load();
        }).catch(function () {
            showToast("网络异常，请重试", "error");
        });
    }

    function confirmDeleteTree(tree) {
        var name = tree.title || tree.slug || "";
        if (!window.confirm("确定删除圣诞树「" + name + "」及其全部祝福？此操作不可撤销。")) return;
        request("/trees/" + encodeURIComponent(tree.slug), { method: "DELETE" })
            .then(function (result) {
                if (result.status === 401) return;
                if (!result.data || result.data.ok !== true) {
                    var msg = result.data && result.data.error ? result.data.error : "HTTP " + result.status;
                    showToast("删除失败：" + msg, "error");
                    return;
                }
                showToast("已删除", "success");
                closeDrawer();
                load();
            })
            .catch(function () { showToast("网络异常，请重试", "error"); });
    }

    function copyShareLink(slug) {
        var url = CHRISTMAS_SITE_BASE + "/tree.html?slug=" + encodeURIComponent(slug);
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(url).then(function () {
                showToast("分享链接已复制", "success");
            }).catch(function () { fallbackCopy(url); });
        } else {
            fallbackCopy(url);
        }
    }

    function fallbackCopy(text) {
        var ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        try {
            document.execCommand("copy");
            showToast("分享链接已复制", "success");
        } catch (e) {
            showToast("复制失败，请手动复制：" + text, "error");
        }
        document.body.removeChild(ta);
    }

    // ---- 祝福操作 ----
    function setOrnamentStatus(id, status) {
        request("/ornaments/" + id, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ status: status })
        }).then(function (result) {
            if (result.status === 401) return;
            if (!result.data || result.data.ok !== true) {
                var msg = result.data && result.data.error ? result.data.error : "HTTP " + result.status;
                showToast("操作失败：" + msg, "error");
                return;
            }
            showToast(status === "hidden" ? "已隐藏" : "已恢复显示", "success");
            if (currentSlug) openDrawer(currentSlug);
        }).catch(function () {
            showToast("网络异常，请重试", "error");
        });
    }

    function deleteOrnament(id) {
        if (!window.confirm("确定删除这条祝福？此操作不可撤销。")) return;
        request("/ornaments/" + id, { method: "DELETE" })
            .then(function (result) {
                if (result.status === 401) return;
                if (!result.data || result.data.ok !== true) {
                    var msg = result.data && result.data.error ? result.data.error : "HTTP " + result.status;
                    showToast("删除失败：" + msg, "error");
                    return;
                }
                showToast("已删除", "success");
                if (currentSlug) openDrawer(currentSlug);
            })
            .catch(function () { showToast("网络异常，请重试", "error"); });
    }

    // ---- 事件绑定 ----
    refreshBtn.addEventListener("click", load);

    var searchTimer = null;
    searchInput.addEventListener("input", function () {
        if (searchTimer) clearTimeout(searchTimer);
        searchTimer = setTimeout(load, 300);
    });
    searchInput.addEventListener("keydown", function (event) {
        if (event.key === "Enter") {
            if (searchTimer) clearTimeout(searchTimer);
            load();
        }
    });

    drawerMask.addEventListener("click", closeDrawer);

    unlockForm.addEventListener("submit", function (event) {
        event.preventDefault();
        var value = unlockInput.value.trim();
        if (!value) {
            unlockError.textContent = "请输入访问口令";
            return;
        }
        setPassword(value);
        unlockError.textContent = "";
        hideUnlock();
        load(); // 口令错误时 load() 会再次弹出解锁层
    });

    // 启动：无口令则先解锁，有口令直接拉取列表
    if (getPassword()) {
        load();
    } else {
        showUnlock();
    }
})();