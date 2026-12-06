/**
 * 评论审核后台逻辑
 * 依赖 Cloudflare Access 保护 /admin/* 路径
 * 所有用户内容均通过 textContent 渲染，防止存储型 XSS
 */
(function () {
    "use strict";

    var API = "/api/admin/comments";
    var currentStatus = "pending";

    var listEl = document.getElementById("list");
    var statusEl = document.getElementById("status");
    var tabsEl = document.getElementById("tabs");
    var refreshBtn = document.getElementById("refreshBtn");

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

    function setStatus(text, isError) {
        statusEl.textContent = text || "";
        statusEl.classList.toggle("is-error", !!isError);
    }

    function formatDate(value) {
        var d = new Date(value);
        if (isNaN(d.getTime())) return value || "";
        var pad = function (n) { return n < 10 ? "0" + n : String(n); };
        return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) +
            " " + pad(d.getHours()) + ":" + pad(d.getMinutes());
    }

    function actionButton(text, cls, onClick) {
        var btn = el("button", "admin-btn " + cls, text);
        btn.type = "button";
        btn.addEventListener("click", onClick);
        return btn;
    }

    function renderComment(comment) {
        var card = el("article", "comment-card");

        var head = el("div", "comment-head");

        head.appendChild(el("span", "comment-nick", comment.nickname || "匿名"));

        if (comment.email) {
            head.appendChild(el("span", "comment-email", comment.email));
        }
        // 仅对 http/https 链接渲染为可点击，避免 javascript: 等危险协议
        if (comment.website && /^https?:\/\//i.test(comment.website)) {
            var link = el("a", "comment-email", comment.website);
            link.href = comment.website;
            link.target = "_blank";
            link.rel = "noopener noreferrer";
            head.appendChild(link);
        }

        var pageSource = comment.page_slug === "contact" ? "联系页" : (comment.page_slug || "-");
        head.appendChild(el("span", "comment-email", "来源: " + pageSource));
        head.appendChild(el("span", "comment-email", formatDate(comment.created_at)));

        card.appendChild(head);

        // 用户内容用 textContent 写入，杜绝 HTML/脚本注入
        card.appendChild(el("p", "comment-content", comment.content || ""));

        var actions = el("div", "comment-actions");
        if (comment.status !== "approved") {
            actions.appendChild(actionButton("通过", "is-approve", function () {
                send("/" + comment.id + "/approve", "POST");
            }));
        }
        if (comment.status !== "spam") {
            actions.appendChild(actionButton("垃圾", "is-spam", function () {
                send("/" + comment.id + "/spam", "POST");
            }));
        }
        actions.appendChild(actionButton("删除", "is-delete", function () {
            send("/" + comment.id, "DELETE");
        }));
        card.appendChild(actions);

        return card;
    }

    function send(path, method) {
        setStatus("处理中…", false);
        fetch(API + path, { method: method })
            .then(function (response) {
                return response.json()
                    .catch(function () { return {}; })
                    .then(function (data) {
                        return { status: response.status, data: data };
                    });
            })
            .then(function (result) {
                if (!result.data || result.data.ok !== true) {
                    var msg = result.data && result.data.error ? result.data.error : "HTTP " + result.status;
                    setStatus("操作失败：" + msg, true);
                    return;
                }
                setStatus("操作成功", false);
                load();
            })
            .catch(function () {
                setStatus("网络异常，请重试", true);
            });
    }

    function load() {
        setStatus("加载中…", false);
        clear(listEl);

        fetch(API + "?status=" + encodeURIComponent(currentStatus), { cache: "no-store" })
            .then(function (response) {
                if (!response.ok) throw new Error("HTTP " + response.status);
                return response.json();
            })
            .then(function (data) {
                clear(listEl);
                var comments = data && data.comments ? data.comments : [];
                if (comments.length === 0) {
                    listEl.appendChild(el("p", "admin-empty", "暂无评论"));
                } else {
                    comments.forEach(function (comment) {
                        listEl.appendChild(renderComment(comment));
                    });
                }
                setStatus("共 " + comments.length + " 条", false);
            })
            .catch(function (error) {
                clear(listEl);
                listEl.appendChild(el("p", "admin-empty", "加载失败：" + error.message));
                setStatus("加载失败", true);
            });
    }

    tabsEl.addEventListener("click", function (event) {
        var tab = event.target.closest(".tab");
        if (!tab) return;
        currentStatus = tab.dataset.status;
        tabsEl.querySelectorAll(".tab").forEach(function (t) {
            t.classList.toggle("is-active", t === tab);
        });
        load();
    });

    refreshBtn.addEventListener("click", load);

    load();
})();