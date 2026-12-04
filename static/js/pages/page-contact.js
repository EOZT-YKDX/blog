/**
 * 联系页渲染
 * 数据来自 data/contact.json：联系方式列表，可复制的条目附带复制按钮
 * 联系方式列表下方追加评论区块：读取 /api/comments 展示已审核留言，并提交新留言
 */

(function () {
    "use strict";

    const App = window.PageApp;
    if (!App) return;

    const create = App.create;

    // Turnstile site key（公开 key，可直接放在前端；部署前请替换为你自己的 key）
    const TURNSTILE_SITE_KEY = "0x4AAAAAAGfNhA8RHD01Jeqv";
    const COMMENTS_API = "/api/comments";
    const PAGE_SLUG = "contact";

    // 人机验证通过后回填的 token；过期或失败时清空
    let turnstileToken = "";
    let turnstileWidgetId = null;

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

    // 非安全上下文下没有剪贴板 API，用临时文本域兜底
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

    function renderRow(item) {
        const row = create("li", "contact-row");

        // 供外部带 hash 跳转时定位：#qq / #wechat / #mail / #github
        if (item.id) row.id = item.id;

        const label = create("span", "label contact-label");

        if (item.icon) {
            const icon = create("img", "contact-icon");
            icon.src = item.icon;
            icon.alt = "";
            icon.loading = "lazy";
            icon.decoding = "async";
            label.appendChild(icon);
        }

        label.appendChild(create("span", "", item.label || ""));
        row.appendChild(label);

        const main = create("div", "contact-main");
        main.appendChild(create("span", "contact-value", item.value || ""));

        if (item.note) main.appendChild(create("span", "contact-note", item.note));
        row.appendChild(main);

        if (item.copy) {
            const button = create("button", "contact-action", "复制");
            button.type = "button";
            button.addEventListener("click", function () {
                copyText(item.value || "", button);
            });
            row.appendChild(button);
        }

        return row;
    }

    // 从工具页等处带 hash 进入时定位到对应联系方式：contact#wechat
    // 定位在加载层淡出之后执行，避免用户先看到列表顶部再被滚下来；
    // 块级居中可同时避开顶部固定导航，无需再算导航高度
    function scrollToHashedItem() {
        const id = window.location.hash.replace("#", "");
        if (!id) return;

        const scroll = function () {
            const row = document.getElementById(id);
            if (!row) return;

            row.scrollIntoView({ behavior: "auto", block: "center" });
        };

        if (typeof window.__pageLoaderOnFinish === "function") {
            window.__pageLoaderOnFinish(scroll);
        } else {
            scroll();
        }
    }

    /* ========== 评论区块 ========== */

    // 服务端返回 ISO 时间，转成本地可读的“年-月-日 时:分”
    function formatDate(value) {
        const date = new Date(value);
        if (isNaN(date.getTime())) return value || "";

        const pad = function (n) {
            return n < 10 ? "0" + n : String(n);
        };

        return date.getFullYear() + "-" + pad(date.getMonth() + 1) + "-" + pad(date.getDate()) +
            " " + pad(date.getHours()) + ":" + pad(date.getMinutes());
    }

    function renderComment(list, comment) {
        const item = create("li", "comment-item");

        const head = create("div", "comment-head");

        const website = comment.website || "";
        if (website && /^https?:\/\//i.test(website)) {
            const author = create("a", "comment-author", comment.nickname || "匿名");
            author.href = website;
            author.target = "_blank";
            author.rel = "noopener noreferrer";
            head.appendChild(author);
        } else {
            head.appendChild(create("span", "comment-author", comment.nickname || "匿名"));
        }

        head.appendChild(create("time", "comment-time", formatDate(comment.created_at)));

        item.appendChild(head);
        item.appendChild(create("p", "comment-content", comment.content || ""));

        list.appendChild(item);
    }

    function loadComments(list) {
        fetch(COMMENTS_API + "?page=" + encodeURIComponent(PAGE_SLUG), { cache: "no-store" })
            .then(function (response) {
                if (!response.ok) throw new Error("HTTP " + response.status);
                return response.json();
            })
            .then(function (data) {
                const comments = Array.isArray(data) ? data : (data && data.comments) || [];

                if (comments.length === 0) {
                    list.appendChild(create("p", "comment-empty", "还没有留言，来抢沙发吧。"));
                    return;
                }

                comments.forEach(function (comment) {
                    renderComment(list, comment);
                });
            })
            .catch(function (error) {
                console.error("加载评论失败：", error);
                list.appendChild(create("p", "comment-empty", "评论加载失败，请稍后重试。"));
            });
    }

    function setMessage(el, text, kind) {
        el.textContent = text || "";
        el.classList.remove("comment-form-error", "comment-form-success");
        if (kind) el.classList.add(kind);
    }

    function createField(labelText, input) {
        const field = create("div", "comment-field");

        const label = create("label", "comment-field-label", labelText);
        label.htmlFor = input.id;

        field.appendChild(label);
        field.appendChild(input);

        return field;
    }

    function renderTurnstile(container) {
        try {
            turnstileWidgetId = window.turnstile.render(container, {
                sitekey: TURNSTILE_SITE_KEY,
                theme: "dark",
                callback: function (token) {
                    turnstileToken = token || "";
                },
                "expired-callback": function () {
                    turnstileToken = "";
                },
                "error-callback": function () {
                    turnstileToken = "";
                }
            });
        } catch (error) {
            console.error("Turnstile 渲染失败：", error);
        }
    }

    // Turnstile 脚本为 async defer，可能晚于表单渲染；轮询等待其就绪后再挂载
    function ensureTurnstile(container) {
        if (window.turnstile && typeof window.turnstile.render === "function") {
            renderTurnstile(container);
            return;
        }

        let attempts = 0;
        const timer = window.setInterval(function () {
            attempts += 1;

            if (window.turnstile && typeof window.turnstile.render === "function") {
                window.clearInterval(timer);
                renderTurnstile(container);
            } else if (attempts >= 100) {
                window.clearInterval(timer);
                container.appendChild(create("p", "comment-form-message comment-form-error", "人机验证组件加载失败，请刷新页面重试。"));
            }
        }, 100);
    }

    function buildCommentForm() {
        const form = create("form", "comment-form");
        form.noValidate = true;

        const nickname = create("input", "comment-input");
        nickname.type = "text";
        nickname.id = "comment-nickname";
        nickname.name = "nickname";
        nickname.autocomplete = "nickname";
        nickname.maxLength = 50;
        nickname.required = true;
        nickname.placeholder = "你的昵称";

        const email = create("input", "comment-input");
        email.type = "email";
        email.id = "comment-email";
        email.name = "email";
        email.autocomplete = "email";
        email.maxLength = 200;
        email.placeholder = "邮箱（可选，不会公开显示）";

        const website = create("input", "comment-input");
        website.type = "url";
        website.id = "comment-website";
        website.name = "website";
        website.autocomplete = "url";
        website.maxLength = 200;
        website.placeholder = "网站（可选）";

        const content = create("textarea", "comment-textarea");
        content.id = "comment-content";
        content.name = "content";
        content.rows = 4;
        content.maxLength = 1000;
        content.required = true;
        content.placeholder = "写下你的留言…";

        // 蜜罐字段：对真人隐藏，机器人误填后静默丢弃
        const honeypot = create("input", "comment-honeypot");
        honeypot.type = "text";
        honeypot.id = "comment-website2";
        honeypot.name = "website2";
        honeypot.tabIndex = -1;
        honeypot.autocomplete = "off";
        honeypot.setAttribute("aria-hidden", "true");

        form.appendChild(createField("昵称", nickname));
        form.appendChild(createField("邮箱（可选）", email));
        form.appendChild(createField("网站（可选）", website));
        form.appendChild(createField("内容", content));
        form.appendChild(honeypot);

        const turnstile = create("div", "comment-turnstile");
        form.appendChild(turnstile);

        const message = create("p", "comment-form-message");
        message.setAttribute("role", "status");
        message.setAttribute("aria-live", "polite");
        form.appendChild(message);

        const submit = create("button", "comment-submit", "提交评论");
        submit.type = "submit";
        form.appendChild(submit);

        ensureTurnstile(turnstile);

        form.addEventListener("submit", function (event) {
            event.preventDefault();

            const nicknameValue = nickname.value.trim();
            const emailValue = email.value.trim();
            const websiteValue = website.value.trim();
            const contentValue = content.value.trim();

            setMessage(message, "", "");

            // 蜜罐：机器人填了隐藏字段，静默丢弃，不给任何反馈
            if (honeypot.value) {
                form.reset();
                return;
            }

            if (!nicknameValue) {
                setMessage(message, "请填写昵称。", "comment-form-error");
                nickname.focus();
                return;
            }

            if (!contentValue) {
                setMessage(message, "请填写评论内容。", "comment-form-error");
                content.focus();
                return;
            }

            if (!turnstileToken) {
                setMessage(message, "请先完成人机验证。", "comment-form-error");
                return;
            }

            setMessage(message, "提交中…", "");
            submit.disabled = true;
            submit.textContent = "提交中…";

            fetch(COMMENTS_API, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    page_slug: PAGE_SLUG,
                    nickname: nicknameValue,
                    email: emailValue,
                    website: websiteValue,
                    website2: honeypot.value,
                    content: contentValue,
                    cf_turnstile_response: turnstileToken
                })
            })
                .then(function (response) {
                    return response.json()
                        .catch(function () {
                            return {};
                        })
                        .then(function (data) {
                            return { status: response.status, data: data };
                        });
                })
                .then(function (result) {
                    if (result.status === 429) {
                        setMessage(message, "提交过于频繁，请稍后再试。", "comment-form-error");
                        return;
                    }

                    if (!result.data || result.data.ok !== true) {
                        const text = result.data && result.data.error ? result.data.error : "评论提交失败，请稍后重试。";
                        setMessage(message, text, "comment-form-error");
                        return;
                    }

                    setMessage(message, "评论已提交，审核后显示。", "comment-form-success");
                    form.reset();
                    turnstileToken = "";

                    if (window.turnstile && typeof window.turnstile.reset === "function") {
                        window.turnstile.reset(turnstileWidgetId);
                    }
                })
                .catch(function (error) {
                    console.error("提交评论失败：", error);
                    setMessage(message, "网络异常，请稍后重试。", "comment-form-error");
                })
                .then(function () {
                    submit.disabled = false;
                    submit.textContent = "提交评论";
                });
        });

        return form;
    }

    function buildCommentsBlock() {
        const block = create("section", "page-block page-block-single comments-section");
        const body = create("div", "block-body");

        body.appendChild(create("h2", "block-title comments-title", "留言 / 评论"));

        const list = create("ul", "comment-list");
        body.appendChild(list);

        body.appendChild(buildCommentForm());

        block.appendChild(body);

        loadComments(list);

        return block;
    }

    App.register("contact", function renderContact(contact) {
        if (!contact || !App.pageBody) return;

        App.renderHead(contact);

        const block = create("section", "page-block page-block-single");
        const body = create("div", "block-body");
        const list = create("ul", "contact-list");

        (contact.items || []).forEach(function (item) {
            list.appendChild(renderRow(item));
        });

        body.appendChild(list);

        if (contact.note) body.appendChild(create("p", "contact-footnote", contact.note));

        block.appendChild(body);

        App.pageBody.innerHTML = "";
        App.pageBody.appendChild(block);
        App.pageBody.appendChild(buildCommentsBlock());

        // 列表渲染完成后才定位，确保目标行已经存在于 DOM 中
        scrollToHashedItem();
    });
})();