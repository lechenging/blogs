(() => {
    'use strict';

    const widget = document.querySelector('[data-maoya]');
    if (!widget) return;

    widget.innerHTML = [
        '<button class="maoya-trigger" type="button" aria-label="冒芽站内助手" title="点击打开助手，按住拖动冒芽" aria-expanded="false" aria-controls="maoya-panel">',
        '  <span class="maoya-avatar" aria-hidden="true"><img src="/assets/maoya.svg" alt="" draggable="false" width="82" height="78"><span class="maoya-avatar-fallback" hidden>芽</span></span>',
        '</button>',
        '<section class="maoya-panel" id="maoya-panel" aria-labelledby="maoya-title" hidden>',
        '  <div class="maoya-panel-header"><h2 class="maoya-title" id="maoya-title">冒芽</h2>',
        '    <button class="maoya-close" type="button" aria-label="关闭站内助手">×</button></div>',
        '  <p class="maoya-prompt">想找篇文章？</p>',
        '  <div class="maoya-actions">',
        '    <button class="maoya-action maoya-search" type="button" hidden>搜索文章</button>',
        '    <a class="maoya-action maoya-home" href="/" hidden>返回首页</a>',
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
    const motion = widget.querySelector('.maoya-motion');
    const searchInput = document.getElementById('search-input');
    const overlay = document.getElementById('image-preview-overlay');
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const motionKey = 'blog-maoya-stay-put';
    const portrait = petImage.src;
    let stayPut = false;
    let timer;
    let movement;
    let scrollTimer;
    let isScrolling = false;
    let isHovered = false;
    let trips = 0;
    let drag = null;
    let suppressClick = false;
    let restUntil = 0;

    try {
        stayPut = localStorage.getItem(motionKey) === 'true';
    } catch {
        // The control still works for this page when storage is unavailable.
    }

    function showImageFallback() {
        petImage.hidden = true;
        resetPosition();
        avatar.querySelector('.maoya-avatar-fallback').hidden = false;
    }

    petImage.addEventListener('error', showImageFallback);


    function updateActions() {
        const path = window.location.pathname.replace(/\/+$/, '') || '/';
        const hash = window.location.hash;
        const isResources = widget.hasAttribute('data-maoya-resource-page')
            || path === '/resources' || hash === '#/resources';
        const isHome = !isResources && !/^#\/(post|series)\//.test(hash);
        const canSearch = isHome && searchInput && searchInput.getClientRects().length > 0;
        search.hidden = !canSearch;
        home.hidden = Boolean(canSearch);
        prompt.textContent = canSearch ? '想找篇文章？' : '回首页就能搜索文章。';
    }

    function showPanel(open, restoreFocus = false) {
        if (open) updateActions();
        panel.hidden = !open;
        trigger.setAttribute('aria-expanded', String(open));
        if (open) {
            placePanel();
            (search.hidden ? home : search).focus({ preventScroll: true });
        } else if (restoreFocus && !widget.hidden) {
            trigger.focus({ preventScroll: true });
        }
        syncActivity();
    }

    // The button travels, but the panel stays in viewport coordinates.
    function placePanel() {
        const pet = trigger.getBoundingClientRect();
        const gap = 12;
        const left = pet.left + (pet.width - panel.offsetWidth) / 2;
        const above = pet.top - gap - panel.offsetHeight;
        const top = above >= gap ? above : pet.bottom + gap;
        panel.style.left = clamp(left, gap, document.documentElement.clientWidth - panel.offsetWidth - gap) + 'px';
        panel.style.top = clamp(top, gap, window.innerHeight - panel.offsetHeight - gap) + 'px';
    }

    const clamp = (n, min, max) => Math.max(min, Math.min(n, max));
    const random = (min, max) => min + Math.random() * (max - min);
    const translate = (x, y) => 'translate(' + x + 'px,' + y + 'px)';

    function pose(name) {
        if (widget.dataset.pose === name) return;
        widget.dataset.pose = name;
        if (!petImage.hidden) petImage.src = name === 'idle' ? portrait : portrait + '#' + name;
    }

    function stop() {
        clearTimeout(timer);
        if (movement) {
            // Freeze at the current pixel, not at the start or end of the flight.
            trigger.style.transform = getComputedStyle(trigger).transform;
            movement.cancel();
            movement = null;
        }
        pose('idle');
    }

    function resetPosition() {
        endDrag(true);
        stop();
        trigger.style.transform = '';
        avatar.style.removeProperty('--facing');
        if (!panel.hidden) placePanel();
    }

    function bounds() {
        const anchor = widget.getBoundingClientRect();
        return {
            anchor,
            maxX: document.documentElement.clientWidth - anchor.width - 12,
            maxY: window.innerHeight - anchor.height - 12
        };
    }

    // Reject landing spots that overlap clickable controls or reading text.
    function clearSpot(x, y, size, allowText = false) {
        for (const dx of [0.15, 0.5, 0.85]) {
            for (const dy of [0.2, 0.8]) {
                const hit = document.elementFromPoint(x + dx * size.width, y + dy * size.height);
                if (!hit || hit.closest('button,a,input,textarea,select,summary,label,[contenteditable],.maoya')) return false;
                if (!allowText && hit.closest('p,h1,h2,h3,pre,li,td')) return false;
            }
        }
        return true;
    }

    function move(kind, x, y, done) {
        const start = trigger.getBoundingClientRect();
        const { anchor, maxY } = bounds();
        const flying = kind === 'fly';
        const distance = Math.hypot(x - start.left, y - start.top);
        const direction = x < start.left ? -1 : 1;
        const at = (left, top) => translate(left - anchor.left, top - anchor.top);
        const frames = [{ transform: at(start.left, start.top) }];
        if (flying) {
            const arc = random(0.15, 0.32) * maxY * (Math.random() < 0.5 ? -1 : 1);
            for (let i = 1; i < 20; i++) {
                const t = i / 20;
                const height = start.top + (y - start.top) * t + arc * Math.sin(Math.PI * t);
                frames.push({ transform: at(start.left + (x - start.left) * t, clamp(height, 12, maxY)) });
            }
        }
        frames.push({ transform: at(x, y) });
        avatar.style.setProperty('--facing', direction);
        pose(kind);
        movement = trigger.animate(frames, {
            duration: flying ? clamp(distance * 3.6, 2000, 5500) : clamp(distance * 17, 900, 3600),
            easing: flying ? 'ease-in-out' : 'linear',
            fill: 'forwards'
        });
        movement.onfinish = event => {
            if (event.target !== movement) return;
            trigger.style.transform = at(x, y);
            movement.cancel();
            movement = null;
            pose('idle');
            done();
        };
    }

    function rest() {
        const nap = trips % 3 === 0;
        pose(nap ? 'sleep' : 'idle');
        timer = setTimeout(nextTrip, nap ? random(6500, 10000) : random(3500, 6500));
    }

    function nod(done) {
        pose('nod');
        timer = setTimeout(done, 1200);
    }

    function walk() {
        const pet = trigger.getBoundingClientRect();
        const { maxX } = bounds();
        const direction = pet.left > maxX / 2 ? -1 : 1;
        const distance = Math.min(random(90, 210), maxX * 0.4);
        for (const sign of [direction, -direction]) {
            const x = clamp(pet.left + sign * distance, 12, maxX);
            if (Math.abs(x - pet.left) > 40 && clearSpot(x, pet.top, pet)) {
                move('walk', x, pet.top, rest);
                return;
            }
        }
        // On a crowded page, march in place rather than stop over a control.
        pose('walk');
        timer = setTimeout(rest, 1450);
    }

    function nextTrip() {
        if (stayPut) {
            trips++;
            nod(rest);
            return;
        }
        const { anchor, maxX, maxY } = bounds();
        if (maxX < 48 || maxY < 48) {
            resetPosition();
            return;
        }
        // Visit upper left, upper right, lower left, lower right with variable landings.
        const right = trips % 2 === 1;
        const high = trips % 4 < 2;
        trips++;
        for (let i = 0; i < 24; i++) {
            const edge = i >= 12;
            const dx = edge ? 12 : random(12, maxX * 0.46);
            const dy = random(12, maxY * 0.48);
            const x = right ? maxX + 12 - dx : dx;
            const y = high ? dy : maxY + 12 - dy;
            if (clearSpot(x, y, anchor, i >= 18)) {
                move('fly', x, y, () => nod(walk));
                return;
            }
        }
        nod(rest);
    }

    function syncActivity() {
        stop();
        if (drag || widget.hidden || petImage.hidden || reducedMotion.matches || document.hidden ||
            isScrolling || isHovered || !panel.hidden || trigger.matches(':focus-visible') ||
            document.activeElement?.matches('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return;
        timer = setTimeout(nextTrip, Math.max(random(3000, 5500), restUntil - performance.now()));
    }

    function syncMotionControl() {
        motion.hidden = reducedMotion.matches;
        motion.textContent = stayPut ? '让它自由飞行' : '让它待在角落';
        if (stayPut || reducedMotion.matches) resetPosition();
        if (!panel.hidden) placePanel();
        syncActivity();
    }

    trigger.addEventListener('click', event => {
        // Browsers can emit click after a captured drag. Keyboard clicks have detail 0.
        if (suppressClick && event.detail !== 0) {
            suppressClick = false;
            return;
        }
        showPanel(panel.hidden);
    });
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

    trigger.addEventListener('pointerenter', event => {
        if (event.pointerType !== 'mouse') return;
        isHovered = true;
        syncActivity();
    });
    trigger.addEventListener('pointerleave', () => {
        isHovered = false;
        syncActivity();
    });
    trigger.addEventListener('pointerdown', event => {
        if (!event.isPrimary || event.button !== 0 || drag) return;
        stop();
        suppressClick = false;
        const pet = trigger.getBoundingClientRect();
        drag = {
            id: event.pointerId, x: event.clientX, y: event.clientY,
            left: pet.left, top: pet.top, original: trigger.style.transform,
            bounds: bounds(), moved: false
        };
        trigger.setPointerCapture(event.pointerId);
    });

    trigger.addEventListener('pointermove', event => {
        if (drag?.id !== event.pointerId) return;
        const dx = event.clientX - drag.x;
        const dy = event.clientY - drag.y;
        if (!drag.moved) {
            if (Math.hypot(dx, dy) < 6) return;
            drag.moved = true;
            trigger.classList.add('is-dragging');
            if (!panel.hidden) showPanel(false);
        }
        const { anchor, maxX, maxY } = drag.bounds;
        const x = clamp(drag.left + dx, 12, maxX);
        const y = clamp(drag.top + dy, 12, maxY);
        trigger.style.transform = translate(x - anchor.left, y - anchor.top);
    });

    function endDrag(cancelled) {
        if (!drag) return;
        const { id, moved, original } = drag;
        drag = null;
        suppressClick = moved || cancelled;
        trigger.classList.remove('is-dragging');
        if (trigger.hasPointerCapture(id)) trigger.releasePointerCapture(id);
        if (cancelled) trigger.style.transform = original;
        else if (moved) restUntil = performance.now() + 10000;
        syncActivity();
    }

    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
        trigger.addEventListener(type, event => {
            if (event.pointerId === drag?.id) endDrag(type !== 'pointerup');
        });
    }
    window.addEventListener('blur', () => endDrag(true));

    document.addEventListener('pointerdown', (event) => {
        if (!panel.hidden && !widget.contains(event.target)) showPanel(false);
    });
    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && drag) {
            event.preventDefault();
            endDrag(true);
            return;
        }
        if (event.key === 'Escape' && !panel.hidden) {
            event.preventDefault();
            showPanel(false, widget.contains(document.activeElement));
        }
    });
    document.addEventListener('focusin', (event) => {
        if (!panel.hidden && !widget.contains(event.target)) showPanel(false);
        else syncActivity();
    });
    document.addEventListener('focusout', () => window.setTimeout(syncActivity, 0));
    document.addEventListener('visibilitychange', syncActivity);
    window.addEventListener('scroll', () => {
        if (!isScrolling) {
            isScrolling = true;
            syncActivity();
        }
        window.clearTimeout(scrollTimer);
        scrollTimer = window.setTimeout(() => {
            isScrolling = false;
            syncActivity();
        }, 250);
    }, { passive: true });
    window.addEventListener('hashchange', () => {
        resetPosition();
        updateActions();
        showPanel(false, panel.contains(document.activeElement));
    });

    function syncOverlay() {
        const isPreviewing = Boolean(overlay && overlay.classList.contains('active'));
        widget.hidden = isPreviewing;
        if (isPreviewing) {
            endDrag(true);
            isHovered = false;
            showPanel(false);
        } else {
            syncActivity();
        }
    }

    if (overlay) {
        new MutationObserver(syncOverlay).observe(overlay, { attributes: true, attributeFilter: ['class'] });
    }
    reducedMotion.addEventListener('change', syncMotionControl);
    window.addEventListener('resize', () => {
        resetPosition();
        syncActivity();
    });

    if (petImage.complete && petImage.naturalWidth === 0) showImageFallback();
    updateActions();
    syncOverlay();
    syncMotionControl();
})();
