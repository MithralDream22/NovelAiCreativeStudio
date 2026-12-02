// ==UserScript==
// @name         NovelAI - Relocate Resolution Controls
// @namespace    http://tampermonkey.net/
// @version      1.1
// @description  Moves the resolution panel directly below the main prompt
// @author       You
// @match        https://novelai.net/*
// @match        https://*.novelai.net/*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(function() {
    'use strict';

    let isScheduled = false;

    function relocateResolution() {
        isScheduled = false;

        const resolution = document.querySelector('.image-gen-resolution');
        const promptMain = document.querySelector('.image-gen-prompt-main');

        if (!resolution || !promptMain) return;

        // Keep resolution directly below the main prompt
        if (promptMain.nextElementSibling === resolution) {
            return;
        }

        promptMain.insertAdjacentElement('afterend', resolution);
    }

    function scheduleRelocate() {
        if (!isScheduled) {
            isScheduled = true;
            requestAnimationFrame(relocateResolution);
        }
    }

    scheduleRelocate();

    const observer = new MutationObserver(() => {
        scheduleRelocate();
    });

    observer.observe(document.body, {
        childList: true,
        subtree: true
    });
})();