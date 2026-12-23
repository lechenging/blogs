(() => {
    'use strict';

    const widget = document.querySelector('[data-maoya]');
    if (!widget) return;

    widget.innerHTML = [
        '<button class="maoya-trigger" type="button" aria-label="冒芽站内助手" aria-expanded="false" aria-controls="maoya-panel">',
        '  <span class="maoya-avatar" aria-hidden="true"><img src="/assets/maoya.svg" alt="" width="82" height="78"><span class="maoya-avatar-fallback" hidden>芽</span></span>',
        '  <span class="maoya-caption">站内助手</span>',
        '</button>',
        '<section class="maoya-panel" id="maoya-panel" aria-labelledby="maoya-title" hidden>',
        '  <div class="maoya-panel-header"><h2 class="maoya-title" id="maoya-title">冒芽</h2>',
        '    <button class="maoya-close" type="button" aria-label="关闭站内助手">×</button></div>',
        '  <p class="maoya-prompt">想找篇文章，还是去翻翻资源？</p>',
        '  <div class="maoya-actions">',
        '    <button class="maoya-action maoya-search" type="button" hidden>搜索文章</button>',
        '    <a class="maoya-action maoya-home" href="/" hidden>返回首页</a>',
        '    <a class="maoya-action maoya-resources" href="/resources">资源目录</a>',
        '  </div>',
        '  <button class="maoya-action maoya-motion" type="button" hidden></button>',
        '</section>'
    ].join('');

    const trigger = widget.querySelector('.maoya-trigger');
    const avatar = widget.querySelector('.maoya-avatar');
    const petImage = avatar.querySelector('img');
    const panel = widget.querySelector('.maoya-panel');
    const close = widget.querySelector('.maoya-close');
    const prompt = widget.querySelector('.maoya-prompt');
    const home = widget.querySelector('.maoya-home');
    const search = widget.querySelector('.maoya-search');
    const resources = widget.querySelector('.maoya-resources');
    const motion = widget.querySelector('.maoya-motion');
    const searchInput = document.getElementById('search-input');
    const overlay = document.getElementById('image-preview-overlay');
    const patrolMedia = window.matchMedia('(min-width: 768px) and (min-height: 461px) and (hover: hover) and (pointer: fine)');
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const motionKey = 'blog-maoya-stay-put';
    let stayPut = false;
    let walkTimer;
    let scrollTimer;
    let isScrolling = false;
    let isHovered = false;

    try {
        stayPut = localStorage.getItem(motionKey) === 'true';
    } catch {
        // The control still works for this page when storage is unavailable.
    }

    function showImageFallback() {
        petImage.hidden = true;
        avatar.querySelector('.maoya-avatar-fallback').hidden = false;
    }

    petImage.addEventListener('error', showImageFallback);
    if (petImage.complete && petImage.naturalWidth === 0) showImageFallback();

    function updateActions() {
        const path = window.location.pathname.replace(/\/+$/, '') || '/';
        const hash = window.location.hash;
        const isResources = widget.hasAttribute('data-maoya-resource-page')
            || path === '/resources' || hash === '#/resources';
        const isHome = !isResources && !/^#\/(post|series)\//.test(hash);
        const canSearch = isHome && searchInput && searchInput.getClientRects().length > 0;
        search.hidden = !canSearch;
        home.hidden = Boolean(canSearch);
        resources.hidden = isResources;
        prompt.textContent = isResources ? '想找篇文章？回首页就能搜。' : '想找篇文章，还是去翻翻资源？';
    }

    function showPanel(open, restoreFocus = false) {
        if (open) updateActions();
        panel.hidden = !open;
        trigger.setAttribute('aria-expanded', String(open));
        if (open) {
            (panel.querySelector('.maoya-actions .maoya-action:not([hidden])') || close).focus();
        } else if (restoreFocus && !widget.hidden) {
            trigger.focus({ preventScroll: true });
        }
        refreshPatrol();
    }

    function canPatrol() {
        const active = document.activeElement;
        return patrolMedia.matches && !reducedMotion.matches && !stayPut && !widget.hidden
            && !document.hidden && !isScrolling && !isHovered && panel.hidden
            && !(active && (widget.contains(active)
                || active.matches('input, textarea, select, [contenteditable]:not([contenteditable="false"])')));
    }

    function refreshPatrol() {
        window.clearTimeout(walkTimer);
        widget.classList.remove('is-walking');
        if (!canPatrol()) return;

        walkTimer = window.setTimeout(() => {
            if (!canPatrol()) return;
            const distance = 98 + Math.round(Math.random() * 74);
            widget.style.setProperty('--maoya-distance', '-' + distance + 'px');
            widget.classList.add('is-walking');
        }, 30000 + Math.round(Math.random() * 60000));
    }

    function syncMotionControl() {
        motion.hidden = !patrolMedia.matches || reducedMotion.matches;
        motion.textContent = stayPut ? '让它出来溜达' : '让它待在角落';
        if (motion.hidden && document.activeElement === motion) close.focus();
        refreshPatrol();
    }

    trigger.addEventListener('click', () => showPanel(panel.hidden));
    close.addEventListener('click', () => showPanel(false, true));
    search.addEventListener('click', () => {
        showPanel(false);
        if (searchInput && searchInput.getClientRects().length > 0) {
            searchInput.focus();
        } else {
            window.location.href = home.href;
        }
    });

    motion.addEventListener('click', () => {
        stayPut = !stayPut;
        try {
            localStorage.setItem(motionKey, String(stayPut));
        } catch {
            // Keep using the in-memory choice.
        }
        syncMotionControl();
    });

    widget.addEventListener('pointerenter', () => {
        isHovered = true;
        refreshPatrol();
    });
    widget.addEventListener('pointerleave', () => {
        isHovered = false;
        refreshPatrol();
    });
    avatar.addEventListener('animationend', (event) => {
        if (event.target === avatar && event.animationName === 'maoya-stroll') refreshPatrol();
    });

    document.addEventListener('pointerdown', (event) => {
        if (!panel.hidden && !widget.contains(event.target)) showPanel(false);
    });
    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && !panel.hidden) {
            event.preventDefault();
            showPanel(false, widget.contains(document.activeElement));
        }
    });
    document.addEventListener('focusin', (event) => {
        if (!panel.hidden && !widget.contains(event.target)) showPanel(false);
        else refreshPatrol();
    });
    document.addEventListener('focusout', () => window.setTimeout(refreshPatrol, 0));
    document.addEventListener('visibilitychange', refreshPatrol);
    window.addEventListener('scroll', () => {
        if (!isScrolling) {
            isScrolling = true;
            refreshPatrol();
        }
        window.clearTimeout(scrollTimer);
        scrollTimer = window.setTimeout(() => {
            isScrolling = false;
            refreshPatrol();
        }, 250);
    }, { passive: true });
    window.addEventListener('hashchange', () => {
        updateActions();
        showPanel(false, panel.contains(document.activeElement));
    });

    function syncOverlay() {
        const isPreviewing = Boolean(overlay && overlay.classList.contains('active'));
        widget.hidden = isPreviewing;
        if (isPreviewing) {
            isHovered = false;
            showPanel(false);
        } else {
            refreshPatrol();
        }
    }

    if (overlay) {
        new MutationObserver(syncOverlay).observe(overlay, { attributes: true, attributeFilter: ['class'] });
    }
    [patrolMedia, reducedMotion].forEach((query) => {
        query.addEventListener('change', syncMotionControl);
    });

    updateActions();
    syncOverlay();
    syncMotionControl();
})();
