// 18 Dec 2026: screenshots for the How-to-use guide (src/help/guide.ts), real app screens captured from the web
// preview, 540x1168 webp (same ratio as a 390x844 phone). Static requires so Metro bundles them.
export const SHOT_RATIO = 540 / 1168;
export const GUIDE_IMAGES: Record<string, number> = {
  'rider-01-signin': require('../../assets/help/rider-01-signin.webp'),
  'rider-02-places': require('../../assets/help/rider-02-places.webp'),
  'rider-03-fares': require('../../assets/help/rider-03-fares.webp'),
  'rider-04-searching': require('../../assets/help/rider-04-searching.webp'),
  'rider-05-onway': require('../../assets/help/rider-05-onway.webp'),
  'rider-06-wait': require('../../assets/help/rider-06-wait.webp'),
  'rider-07-code': require('../../assets/help/rider-07-code.webp'),
  'rider-08-pay': require('../../assets/help/rider-08-pay.webp'),
  'rider-09-update': require('../../assets/help/rider-09-update.webp'),
  'captain-01-kyc': require('../../assets/help/captain-01-kyc.webp'),
  'captain-02-online': require('../../assets/help/captain-02-online.webp'),
  'captain-03-busy': require('../../assets/help/captain-03-busy.webp'),
  'captain-04-request': require('../../assets/help/captain-04-request.webp'),
  'captain-05-wait': require('../../assets/help/captain-05-wait.webp'),
  'captain-06-code': require('../../assets/help/captain-06-code.webp'),
  'captain-07-earnings': require('../../assets/help/captain-07-earnings.webp'),
  'captain-08-challenge': require('../../assets/help/captain-08-challenge.webp'),
  'captain-09-commission': require('../../assets/help/captain-09-commission.webp'),
  'captain-10-update': require('../../assets/help/captain-10-update.webp'),
};
