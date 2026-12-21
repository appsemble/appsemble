import RobotsTxt from 'lighthouse/core/gather/gatherers/seo/robots-txt.js';

/**
 * Fetch robots.txt the way a crawler does: on its own connection, independent of the page.
 *
 * Lighthouse fetches it through the page's connection at the lowest priority, with a 2 second
 * timeout, right after the page has loaded. At that moment the app's service worker is still
 * precaching, so the response is queued behind those downloads and often arrives too late.
 */
export default class CrawlerRobotsTxt extends RobotsTxt {
  // eslint-disable-next-line class-methods-use-this -- Lighthouse calls it on the gatherer instance.
  async getArtifact({ baseArtifacts }) {
    try {
      const response = await fetch(new URL('/robots.txt', baseArtifacts.URL.finalDisplayedUrl), {
        signal: AbortSignal.timeout(2000),
      });
      return { status: response.status, content: response.ok ? await response.text() : null };
    } catch (error) {
      return { status: null, content: null, errorMessage: error.message };
    }
  }
}
