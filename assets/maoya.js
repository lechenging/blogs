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
        '  <fieldset class="maoya-motion"><legend>活动模式</legend>',
        '    <label><input type="radio" name="maoya-mode" value="free">',
        '      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 10 21 3l-7 18-3-8-8-3Zm8 3L21 3"/></svg>',
        '      <span>自由活动<small>文章页自动陪读</small></span></label>',
        '    <label><input type="radio" name="maoya-mode" value="quiet">',
        '      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14"/></svg>',
        '      <span>安静陪读</span></label>',
        '    <label><input type="radio" name="maoya-mode" value="fixed">',
        '      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 22S4 14 4 10a8 8 0 1 1 16 0c0 4-8 12-8 12Z"/><circle cx="12" cy="10" r="3"/></svg>',
        '      <span>固定位置</span></label>',
        '  </fieldset>',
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
    let mode = 'free';
    let art, moodTimer, napTimer, gazeFrame;
    let night = false;
    let lastInput = performance.now();
    let lastClick = -Infinity, clicks = 0;
    let finishedReading = false;
    let lastPointer, dodgeAfter = 0;
    let sliding = false;
    let timer;
    let movement;
    let scrollTimer;
    let isScrolling = false;
    let isHovered = false;
    let trips = 0;
    let clockVisited = false;
    let drag = null;
    let suppressClick = false;
    let restUntil = 0;

    try {
        const saved = localStorage.getItem(motionKey);
        if (saved === 'true' || saved === 'fixed') mode = 'fixed';
        if (saved === 'quiet') mode = 'quiet';
    } catch {
        // The control still works for this page when storage is unavailable.
    }

    function showImageFallback() {
        if (art) return;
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

    // Shadow DOM keeps the portrait's gradients and animations local.
    async function loadPortrait() {
        try {
            const response = await fetch(portrait, { mode: 'same-origin' });
            if (!response.ok) return;
            const doc = new DOMParser().parseFromString(await response.text(), 'image/svg+xml');
            if (doc.documentElement.localName !== 'svg') return;
            const host = document.createElement('span');
            host.className = 'maoya-art';
            const root = host.attachShadow({ mode: 'open' });
            art = document.importNode(doc.documentElement, true);
            art.style.cssText = 'width:100%;height:100%;display:block';
            root.append(art);
            petImage.replaceWith(host);
            petImage.hidden = false;
            avatar.querySelector('.maoya-avatar-fallback').hidden = true;
            updateNight();
            renderPose();
        } catch {
            // Keep the original image and its fragment animations offline.
        }
    }

    function updateNight() {
        const hour = new Date().getHours();
        night = hour >= 22 || hour < 6;
        art?.toggleAttribute('data-night', night);
    }

    function mood(name, duration = 1200) {
        clearTimeout(moodTimer);
        if (!art) return;
        delete art.dataset.mood;
        if (!name || reducedMotion.matches) return;
        art.dataset.mood = name;
        moodTimer = setTimeout(() => delete art.dataset.mood, duration);
    }

    function renderPose() {
        const name = widget.dataset.pose || 'idle';
        if (art) {
            art.dataset.pose = name;
            art.querySelector('.active')?.classList.remove('active');
            art.querySelector('#' + name)?.classList.add('active');
        } else if (!petImage.hidden) {
            petImage.src = ['fly', 'walk', 'nod', 'sleep'].includes(name) ? portrait + '#' + name : portrait;
        }
    }

    function pose(name) {
        if (widget.dataset.pose === name) return;
        widget.dataset.pose = name;
        widget.classList.toggle('maoya-flip', name === 'fly' && Math.random() < .2);
        renderPose();
    }

    function stop() {
        clearTimeout(timer);
        sliding = false;
        if (widget.dataset.pose === 'sleep' || art?.dataset.mood === 'yawn') mood('wake', 900);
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
        follow(frames, flying ? clamp(distance * 3.6, 2000, 5500) : clamp(distance * 17, 900, 3600),
            flying ? 'ease-in-out' : 'linear', done);
    }

    function follow(frames, duration, easing, done) {
        movement = trigger.animate(frames, { duration, easing, fill: 'forwards' });
        movement.onfinish = event => {
            if (event.target !== movement) return;
            trigger.style.transform = frames[frames.length - 1].transform;
            movement.cancel();
            movement = null;
            pose('idle');
            done();
        };
    }

    function rest() {
        pose('idle');
        timer = setTimeout(nextTrip, random(3500, 6500));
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

    function clockSeat() {
        const clock = document.querySelector('.clock-case')?.getBoundingClientRect();
        if (!clock?.width) return null;
        const { anchor, maxX, maxY } = bounds();
        const x = clock.left + (clock.width - anchor.width) / 2;
        // The body rests on the curved rim; the feet hang in front of it.
        const y = clock.top - anchor.height * .78;
        if (x < 12 || x > maxX || y < 12 || y > maxY) return null;
        return { x, y, clock, anchor };
    }

    function sitOnClock() {
        const seat = clockSeat();
        if (!seat) return syncActivity();
        const { x, y, anchor } = seat;
        trigger.style.transform = translate(x - anchor.left, y - anchor.top);
        clockVisited = true;
        clearTimeout(timer);
        pose('sit');
        timer = setTimeout(nextTrip, 12000);
    }

    function flyToClock() {
        const seat = clockSeat();
        if (!seat || !clearSpot(seat.x, seat.y, seat.anchor)) return false;
        move('fly', seat.x, seat.y, sitOnClock);
        return true;
    }

    function dock() {
        const { anchor, maxX, maxY } = bounds();
        const targets = [...document.querySelectorAll('.clock-case,.search-well,.semi-post-card')];
        if (!targets.length) return false;
        const first = Math.floor(random(0, targets.length));
        for (let i = 0; i < targets.length; i++) {
            const target = targets[(first + i) % targets.length];
            if (target.matches('.clock-case')) {
                if (flyToClock()) return true;
                continue;
            }
            const rect = target.getBoundingClientRect();
            const x = rect.left + (rect.width - anchor.width) / 2;
            const y = rect.top - anchor.height;
            if (!rect.width || y < 12 || y > maxY || x < 12 || x > maxX || !clearSpot(x, y, anchor)) continue;
            move('fly', x, y, () => {
                pose('sit');
                timer = setTimeout(nextTrip, 8000);
            });
            return true;
        }
        return false;
    }

    function nextTrip() {
        if (paused()) return syncActivity();
        if (!clockVisited && flyToClock()) return;
        if (trips % 3 === 2 && dock()) {
            trips++;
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

    function reading() {
        return /^#\/post\//.test(location.hash);
    }

    function roaming() {
        return mode === 'free' && !reading();
    }

    function paused() {
        return drag || widget.hidden || petImage.hidden || reducedMotion.matches || document.hidden ||
            isScrolling || isHovered || !panel.hidden || trigger.matches(':focus-visible') ||
            document.activeElement?.matches('input, textarea, select, [contenteditable]:not([contenteditable="false"])');
    }

    function nap() {
        const remaining = lastInput + (night ? 25000 : 45000) - performance.now();
        if (paused()) return;
        if (remaining > 0) {
            napTimer = setTimeout(nap, remaining);
            return;
        }
        stop();
        mood('yawn');
        timer = setTimeout(() => pose('sleep'), 1200);
    }

    function active() {
        lastInput = performance.now();
        if (widget.dataset.pose === 'sleep' || art?.dataset.mood === 'yawn') syncActivity();
    }

    function syncActivity() {
        if (drag?.moved || (sliding && !paused())) return;
        clearTimeout(napTimer);
        stop();
        if (paused()) return;
        napTimer = setTimeout(nap, Math.max(1500, lastInput + (night ? 25000 : 45000) - performance.now()));
        if (roaming()) {
            const delay = !clockVisited && clockSeat() ? 1200 : random(3000, 5500);
            timer = setTimeout(nextTrip, Math.max(delay, restUntil - performance.now()));
        }
    }

    function syncMotionControl() {
        motion.querySelector('input[value="' + mode + '"]').checked = true;
        motion.hidden = reducedMotion.matches;
        if (mode === 'quiet' || reducedMotion.matches || (reading() && mode === 'free')) resetPosition();
        if (!panel.hidden) placePanel();
        syncActivity();
    }

    function look(event) {
        active();
        if (!art || event.pointerType !== 'mouse' || reducedMotion.matches || widget.hidden || drag || gazeFrame) return;
        gazeFrame = requestAnimationFrame(() => {
            gazeFrame = 0;
            const pet = trigger.getBoundingClientRect();
            const dx = event.clientX - pet.left - pet.width / 2;
            const dy = event.clientY - pet.top - pet.height / 2;
            const distance = Math.hypot(dx, dy);
            const scale = distance > 450 ? 0 : 6 / Math.max(75, distance);
            art.style.setProperty('--look-x', dx * scale * (Number(avatar.style.getPropertyValue('--facing')) || 1) + 'px');
            art.style.setProperty('--look-y', dy * scale + 'px');
            const prev = lastPointer;
            lastPointer = { distance, time: event.timeStamp };
            if (!prev || !roaming() || movement || paused() || event.buttons || distance < 85 || distance > 150 ||
                event.timeStamp < Math.max(restUntil, dodgeAfter) || event.timeStamp - prev.time > 90 ||
                prev.distance - distance < Math.max(28, event.timeStamp - prev.time) || Math.random() > .15) return;
            const { maxX, maxY } = bounds();
            const x = clamp(pet.left - dx, 12, maxX);
            const y = clamp(pet.top - dy, 12, maxY);
            if (!clearSpot(x, y, pet)) return;
            dodgeAfter = event.timeStamp + 30000;
            stop();
            mood('startled');
            move('fly', x, y, rest);
        });
    }

    document.addEventListener('pointermove', look, { passive: true });
    document.addEventListener('pointerdown', active, true);
    document.addEventListener('keydown', active, true);

    trigger.addEventListener('click', event => {
        // Browsers can emit click after a captured drag. Keyboard clicks have detail 0.
        if (suppressClick && event.detail !== 0) {
            suppressClick = false;
            return;
        }
        const now = performance.now();
        clicks = now - lastClick < 550 ? clicks + 1 : 1;
        lastClick = now;
        const rect = trigger.getBoundingClientRect();
        if (clicks >= 3) mood('grumpy', 1800);
        else if (event.detail && event.clientY < rect.top + rect.height * .3) mood('shy');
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

    motion.addEventListener('change', event => {
        mode = event.target.value;
        try {
            localStorage.setItem(motionKey, mode);
        } catch {
            // Keep using the in-memory choice.
        }
        syncMotionControl();
    });

    trigger.addEventListener('pointerenter', event => {
        if (event.pointerType !== 'mouse' || sliding) return;
        isHovered = true;
        if (widget.dataset.pose !== 'sit') syncActivity();
    });
    trigger.addEventListener('pointerleave', () => {
        isHovered = false;
        if (widget.dataset.pose !== 'sit') syncActivity();
    });
    trigger.addEventListener('pointerdown', event => {
        if (!event.isPrimary || event.button !== 0 || drag) return;
        stop();
        suppressClick = false;
        const pet = trigger.getBoundingClientRect();
        drag = {
            id: event.pointerId, x: event.clientX, y: event.clientY,
            left: pet.left, top: pet.top, original: trigger.style.transform,
            bounds: bounds(), moved: false, time: event.timeStamp,
            lastX: event.clientX, lastY: event.clientY, vx: 0, vy: 0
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
            trigger.blur();
            trigger.classList.add('is-dragging');
            if (!panel.hidden) showPanel(false);
        }
        mood(null);
        pose('drag');
        const dt = Math.max(12, event.timeStamp - drag.time);
        drag.vx = (event.clientX - drag.lastX) / dt;
        drag.vy = (event.clientY - drag.lastY) / dt;
        drag.lastX = event.clientX;
        drag.lastY = event.clientY;
        drag.time = event.timeStamp;
        avatar.style.setProperty('--tilt', clamp(-drag.vx * 12, -24, 24) + 'deg');
        const { anchor, maxX, maxY } = drag.bounds;
        const x = clamp(drag.left + dx, 12, maxX);
        const y = clamp(drag.top + dy, 12, maxY);
        trigger.style.transform = translate(x - anchor.left, y - anchor.top);
    });

    // Sample a damped trajectory; interpolate only between in-bounds points.
    function toss({ vx, vy, bounds: { anchor, maxX, maxY } }) {
        clearTimeout(timer);
        sliding = true;
        const pet = trigger.getBoundingClientRect();
        let x = pet.left, y = pet.top;
        const scale = Math.min(1, 3 / Math.hypot(vx, vy));
        vx *= scale;
        vy *= scale;
        const frames = [];
        for (let i = 0; i < 42; i++) {
            frames.push({ transform: translate(x - anchor.left, y - anchor.top) });
            x += vx * 16;
            y += vy * 16;
            if (x < 12 || x > maxX) vx *= -.55;
            if (y < 12 || y > maxY) vy *= -.55;
            x = clamp(x, 12, maxX);
            y = clamp(y, 12, maxY);
            vx *= .91;
            vy *= .91;
        }
        mood('startled', 650);
        follow(frames, 656, 'linear', () => {
            sliding = false;
            mood('dizzy', 1650);
            syncActivity();
        });
    }

    function endDrag(cancelled, time) {
        if (!drag) return;
        const released = drag;
        const { id, moved, original, vx, vy } = released;
        drag = null;
        suppressClick = moved || cancelled;
        trigger.classList.remove('is-dragging');
        if (trigger.hasPointerCapture(id)) trigger.releasePointerCapture(id);
        if (cancelled) trigger.style.transform = original;
        else if (moved) restUntil = performance.now() + 10000;
        if (moved && !cancelled) isHovered = false;
        syncActivity();
        if (!moved || cancelled || !roaming() || paused()) return;
        const seat = clockSeat();
        if (seat) {
            const pet = trigger.getBoundingClientRect();
            const { clock } = seat;
            const cx = pet.left + pet.width / 2;
            const cy = pet.top + pet.height / 2;
            if (cx >= clock.left && cx <= clock.right && cy >= seat.y && cy <= clock.bottom) {
                sitOnClock();
                return;
            }
        }
        if (time - released.time < 80 && Math.hypot(vx, vy) > 1.1) toss(released);
    }

    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
        trigger.addEventListener(type, event => {
            if (event.pointerId === drag?.id) endDrag(type !== 'pointerup', event.timeStamp);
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
    document.addEventListener('visibilitychange', () => {
        updateNight();
        active();
        syncActivity();
    });

    document.addEventListener('maoya:copied', () => {
        if (paused()) return;
        active();
        stop();
        nod(syncActivity);
    });

    function checkReading() {
        if (finishedReading || !reading() || paused() || window.scrollY < 40) return;
        const content = document.getElementById('post-content');
        const rect = content?.getBoundingClientRect();
        if (!rect?.height || rect.bottom > window.innerHeight + 12) return;
        finishedReading = true;
        mood('happy', 900);
        avatar.animate([{ translate: '0 0' }, { translate: '0 -13px' }, { translate: '0 0' }],
            { duration: 380, iterations: 2, easing: 'ease-in-out' });
    }

    window.addEventListener('scroll', () => {
        active();
        if (!isScrolling) {
            isScrolling = true;
            syncActivity();
        }
        window.clearTimeout(scrollTimer);
        scrollTimer = window.setTimeout(() => {
            isScrolling = false;
            syncActivity();
            checkReading();
        }, 250);
    }, { passive: true });
    window.addEventListener('hashchange', () => {
        finishedReading = false;
        clockVisited = false;
        active();
        if (mode !== 'fixed') resetPosition();
        else endDrag(true);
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
    updateNight();
    setInterval(updateNight, 60000);
    loadPortrait();
    updateActions();
    syncOverlay();
    syncMotionControl();
})();
