// 18 Dec 2026: in-app "How to use this app" guide. Pure data (tested in test/helpGuide.test.ts); images live in
// assets/help/<image>.webp and are bound in ./guideImages.ts. Rider app and Captain app each get their own steps.
// Only describe features that exist. Numbers the admin can change (free waiting minutes, per-minute charge, surge cap,
// challenge targets) are NOT written here: the app shows the current values on screen.
import type { AppVariant } from '../variant';

export type Bi = { en: string; ur: string };
export type GuideStep = { id: string; icon: string; image: string; title: Bi; body: Bi; tip?: Bi };

export const RIDER_GUIDE: GuideStep[] = [
  {
    id: 'signin', icon: '📱', image: 'rider-01-signin',
    title: { en: 'Sign in', ur: 'Sign in karein' },
    body: {
      en: 'Enter your mobile number and tap Continue. Type the 6-digit code we send you by SMS. New here? Add your name and your account is ready. You can also use Continue with Google where it is shown.',
      ur: 'Apna mobile number likhein aur Continue dabayen. SMS mein aane wala 6 digit code likhein. Naye hain? Apna naam likhein, account ban jayega. Jahan nazar aaye, Continue with Google bhi istemal kar sakte hain.',
    },
  },
  {
    id: 'places', icon: '📍', image: 'rider-02-places',
    title: { en: 'Choose pickup and drop', ur: 'Pickup aur drop chunein' },
    body: {
      en: 'Tap "Where from?" and "Where to?". Search a Skardu place by name, or move the map and pin the exact spot. The 📍 button brings the map back to where you are.',
      ur: '"Where from?" aur "Where to?" dabayen. Skardu ki jagah ka naam search karein, ya map hila kar sahi jagah pin karein. 📍 button map ko aap ki jagah par wapas le aata hai.',
    },
  },
  {
    id: 'fares', icon: '💰', image: 'rider-03-fares',
    title: { en: 'See the fare before you book', ur: 'Book se pehle kiraya dekhein' },
    body: {
      en: 'Pick Bike, Mini or Car. Each one shows its fare before you book. ⚡ High demand means more riders than captains near you, so fares are a bit higher and the extra goes to your captain. 🌙 Quiet time means many free captains, so you get a discount paid by Skardu Ride.',
      ur: 'Bike, Mini ya Car chunein. Har ek ka kiraya book karne se pehle nazar aata hai. ⚡ High demand ka matlab hai qareeb captains kam aur riders zyada hain, is liye kiraya thora zyada hota hai aur ye izafa aap ke captain ko milta hai. 🌙 Quiet time mein bohat se captains free hote hain, is liye discount milta hai jo Skardu Ride deta hai.',
    },
  },
  {
    id: 'book', icon: '🚕', image: 'rider-04-searching',
    title: { en: 'Book and find a captain', ur: 'Book karein, captain dhoondein' },
    body: {
      en: 'Choose Cash or an online option if shown, then tap Book. We send your request to nearby captains. If no captain accepts in time, the request cancels by itself with no fee, and you can book again.',
      ur: 'Cash ya (agar nazar aaye) online option chunein, phir Book dabayen. Aap ki request qareeb captains ko jaati hai. Agar waqt par koi captain accept na kare to request khud cancel ho jaati hai, koi fee nahi, aap dobara book kar sakte hain.',
    },
  },
  {
    id: 'onway', icon: '🗺️', image: 'rider-05-onway',
    title: { en: 'Captain on the way', ur: 'Captain raste mein hai' },
    body: {
      en: 'You see the captain\'s name, photo, vehicle and number plate, and the car moving live on the map. Use 💬 Message or 📞 Call to talk to your captain. Slide the sheet up for trip details or to cancel.',
      ur: 'Captain ka naam, photo, gaari aur number plate nazar aata hai, aur map par gaari live chalti dikhti hai. Captain se baat ke liye 💬 Message ya 📞 Call istemal karein. Trip ki tafseel ya cancel ke liye neeche wali sheet upar khenchein.',
    },
  },
  {
    id: 'wait', icon: '⏱️', image: 'rider-06-wait',
    title: { en: 'Waiting time at pickup', ur: 'Pickup par intezar ka waqt' },
    body: {
      en: 'When the captain arrives, a timer shows your free waiting time. After it ends a small per-minute waiting charge is added to the fare; the app shows the exact amount. Running late? Tap "Please give me 5 min" to ask your captain for more free time.',
      ur: 'Captain pohnchte hi timer aap ka free intezar ka waqt dikhata hai. Us ke baad har minute ka thora sa waiting charge kiraye mein judta hai; app sahi raqam dikhati hai. Der ho rahi hai? "Please give me 5 min" dabayen aur captain se mazeed free waqt maangein.',
    },
  },
  {
    id: 'code', icon: '🔐', image: 'rider-07-code',
    title: { en: 'Your ride code', ur: 'Aap ka ride code' },
    body: {
      en: 'Your app shows a 4-digit ride code. Tell it to the captain only when you sit in the vehicle. The trip starts only with this code, so nobody else can take your ride.',
      ur: 'Aap ki app mein 4 digit ka ride code nazar aata hai. Ye code captain ko sirf gaari mein baith kar batayen. Trip sirf isi code se start hoti hai, is liye koi aur aap ki ride nahi le sakta.',
    },
  },
  {
    id: 'pay', icon: '💳', image: 'rider-08-pay',
    title: { en: 'Pay and rate', ur: 'Payment aur rating' },
    body: {
      en: 'At the end, pay the captain the total in cash, or choose online payment (bank / wallet): send the fare to the Skardu Ride account shown and enter the transaction ID (TID). Then give your captain stars and an optional note.',
      ur: 'Aakhir mein captain ko total cash dein, ya online payment (bank / wallet) chunein: dikhaye gaye Skardu Ride account mein kiraya bhejein aur transaction ID (TID) likhein. Phir captain ko stars aur chahein to note dein.',
    },
  },
  {
    id: 'update', icon: '⬆️', image: 'rider-09-update',
    title: { en: 'Keep the app updated', ur: 'App update rakhein' },
    body: {
      en: 'Profile → App updates → Check for updates. If a new version is ready, tap Download & install: it downloads inside the app and Android\'s installer opens. If Android asks, allow "Install unknown apps" for Skardu Ride.',
      ur: 'Profile → App updates → Check for updates. Naya version ho to Download & install dabayen: app ke andar download hota hai aur Android ka installer khul jata hai. Android pooche to Skardu Ride ke liye "Install unknown apps" allow karein.',
    },
    tip: { en: 'Your past rides and receipts are in the Rides tab.', ur: 'Aap ki purani rides Rides tab mein hain.' },
  },
];

export const CAPTAIN_GUIDE: GuideStep[] = [
  {
    id: 'kyc', icon: '🪪', image: 'captain-01-kyc',
    title: { en: 'Sign in and get verified', ur: 'Sign in aur verification' },
    body: {
      en: 'Sign in with your mobile number. Add a clear photo of your CNIC first: the app reads your name, CNIC number and expiry date and fills them in (check them). Add your vehicle and the other photos: CNIC back, selfie, driving licence and vehicle registration. The app checks your CNIC is valid and your selfie matches it; an admin gives the final approval, then you can go online.',
      ur: 'Mobile number se sign in karein. Pehle CNIC ki saaf photo lagayein: app aap ka naam, CNIC number aur expiry date khud parh kar bhar deti hai (check kar lein). Gaari ki tafseel aur baqi photos lagayein: CNIC back, selfie, driving licence aur gaari ki registration. App check karti hai ke CNIC valid hai aur selfie CNIC se milti hai; aakhri approval admin deta hai, phir aap online ho sakte hain.',
    },
  },
  {
    id: 'online', icon: '🟢', image: 'captain-02-online',
    title: { en: 'Go online', ur: 'Online ho jayen' },
    body: {
      en: 'Turn on the switch at the top. While you are online, nearby ride requests come to you, with a notification. Turn it off when you stop driving.',
      ur: 'Upar wala switch on karein. Online rehte hue qareeb ki ride requests notification ke sath aati hain. Gaari chalana band karein to switch off kar dein.',
    },
  },
  {
    id: 'busy', icon: '🔥', image: 'captain-03-busy',
    title: { en: 'Busy areas', ur: 'Busy areas' },
    body: {
      en: 'Busy areas lists places where riders are waiting and captains are few. Fares there are higher and the extra is yours. Tap an area to navigate there.',
      ur: 'Busy areas mein woh jagahen hain jahan riders intezar mein hain aur captains kam hain. Wahan kiraya zyada hota hai aur izafa aap ka hai. Kisi area par tap karein to wahan ka rasta khul jata hai.',
    },
  },
  {
    id: 'accept', icon: '🔔', image: 'captain-04-request',
    title: { en: 'Accept a ride', ur: 'Ride accept karein' },
    body: {
      en: 'A request shows the pickup, drop, distance and fare. Tap Accept to take it. Then tap Navigate to open the route to the rider, and use Message or Call if you need to.',
      ur: 'Request mein pickup, drop, faasla aur kiraya nazar aata hai. Lene ke liye Accept dabayen. Phir rider tak rasta kholne ke liye Navigate dabayen, aur zaroorat ho to Message ya Call karein.',
    },
  },
  {
    id: 'wait', icon: '⏱️', image: 'captain-05-wait',
    title: { en: 'Arrived: waiting time', ur: 'Pohnch gaye: intezar ka waqt' },
    body: {
      en: 'Tap "I\'ve arrived at pickup" when you reach it. The rider gets free waiting minutes; after that a waiting charge is added to the fare, and the screen shows it. If the rider asks for 5 more minutes, answer Yes or No.',
      ur: 'Pickup par pohnch kar "Pickup par pohnch gaya" dabayen. Rider ko kuch free minute milte hain; us ke baad waiting charge kiraye mein judta hai, aur screen par nazar aata hai. Rider 5 minute aur maange to Yes ya No mein jawab dein.',
    },
  },
  {
    id: 'code', icon: '🔐', image: 'captain-06-code',
    title: { en: 'Start with the ride code', ur: 'Ride code se start karein' },
    body: {
      en: 'When the rider sits in, tap Start trip and type the 4-digit code from the rider\'s app. The trip starts only with the right code.',
      ur: 'Rider baith jaye to Start trip dabayen aur rider ki app wala 4 digit code likhein. Sahi code ke baghair trip start nahi hoti.',
    },
  },
  {
    id: 'complete', icon: '✅', image: 'captain-07-earnings',
    title: { en: 'Complete trip and earnings', ur: 'Trip complete aur kamai' },
    body: {
      en: 'At the drop, tap Complete trip and collect the total shown (cash), or the app tells you the rider paid online. Your earnings for today and this week, trips and the commission are on the Drive screen.',
      ur: 'Drop par Complete trip dabayen aur dikhaya gaya total (cash) lein, ya app batayegi ke rider ne online pay kiya hai. Aaj aur is hafte ki kamai, trips aur commission Drive screen par nazar aate hain.',
    },
  },
  {
    id: 'challenge', icon: '🏆', image: 'captain-08-challenge',
    title: { en: 'Weekly challenge', ur: 'Weekly challenge' },
    body: {
      en: 'Complete rides to reach the challenge targets and earn a bonus. Your challenge starts on the day you became a captain and lasts 7 days, then a new one starts. The card shows each target, the bonus, how many rides you have done and the days left. Bonuses come from Skardu Ride\'s share, not from riders.',
      ur: 'Rides complete karke challenge ke targets poore karein aur bonus kamayen. Aap ka challenge us din se shuru hota hai jab aap captain bane, 7 din chalta hai, phir naya shuru hota hai. Card par har target, bonus, aap ki ab tak ki rides aur baqi din nazar aate hain. Bonus Skardu Ride ke hisse se milta hai, riders se nahi.',
    },
  },
  {
    id: 'commission', icon: '🧾', image: 'captain-09-commission',
    title: { en: 'Pay your commission', ur: 'Commission ada karein' },
    body: {
      en: 'Skardu Ride takes a commission only on rides you complete. Profile → Commission shows what is due. Tap Pay with Easypaisa, send the amount, then enter the transaction ID (TID). Nothing due means nothing to pay.',
      ur: 'Skardu Ride sirf complete ki hui rides par commission leta hai. Profile → Commission mein baqaya nazar aata hai. Pay with Easypaisa dabayen, raqam bhejein, phir transaction ID (TID) likhein. Kuch baqi nahi to kuch dena nahi.',
    },
  },
  {
    id: 'update', icon: '⬆️', image: 'captain-10-update',
    title: { en: 'Keep the app updated', ur: 'App update rakhein' },
    body: {
      en: 'Profile → App updates → Check for updates. If a new version is ready, tap Download & install: it downloads inside the app and Android\'s installer opens. If Android asks, allow "Install unknown apps" for Skardu Ride Captain.',
      ur: 'Profile → App updates → Check for updates. Naya version ho to Download & install dabayen: app ke andar download hota hai aur Android ka installer khul jata hai. Android pooche to Skardu Ride Captain ke liye "Install unknown apps" allow karein.',
    },
  },
];

export const guideFor = (variant: AppVariant): GuideStep[] => (variant === 'captain' ? CAPTAIN_GUIDE : RIDER_GUIDE);
export const pick = (b: Bi, lang: string) => (lang === 'ur' ? b.ur : b.en);
