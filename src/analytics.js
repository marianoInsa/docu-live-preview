const GA_ID = 'G-77C1GEG9C8';
const GA_SRC = `https://www.googletagmanager.com/gtag/js?id=${GA_ID}`;

let injected = false;
let scheduled = false;

/**
 * Load Google Analytics after page load and idle time.
 * @param {{ win?: any, doc?: any, delayMs?: number }} [options]
 * @returns {void}
 */
export function scheduleAnalytics({ win = window, doc = document, delayMs = 2500 } = {}) {
    if (injected || scheduled) return;
    scheduled = true;

    const inject = () => {
        if (injected) return;
        injected = true;

        const script = doc.createElement('script');
        script.async = true;
        script.src = GA_SRC;
        doc.head.appendChild(script);

        win.dataLayer = win.dataLayer || [];
        win.gtag = function gtag() {
            win.dataLayer.push(arguments);
        };
        win.gtag('js', new Date());
        win.gtag('config', GA_ID);
    };

    const scheduleIdle = () => {
        if (typeof win.requestIdleCallback === 'function') {
            win.requestIdleCallback(inject, { timeout: delayMs });
        } else {
            win.setTimeout(inject, delayMs);
        }
    };

    if (doc.readyState === 'complete') {
        scheduleIdle();
    } else {
        win.addEventListener('load', scheduleIdle, { once: true });
    }
}
