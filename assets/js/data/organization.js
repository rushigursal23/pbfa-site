/* =========================================================
   PBFA – organisation facts (single source of truth)
   Source: content supplied by PBFA. Marathi text is kept exactly
   as supplied. English text is a translation – please review.
   Items marked  CONFIRM  still need verification by PBFA.
   ========================================================= */
export const organization = {
  shortName: "PBFA",
  name: {
    en: "Progressive Breeder Farmers Association",
    mr: "प्रोग्रेसिव्ह ब्रीडर फार्मर्स असोसिएशन",
  },
  region: { en: "Maharashtra State", mr: "महाराष्ट्र राज्य" },
  motto: { en: "Unity is Strength", mr: "Unity is Strength" }, // from the logo ribbon
  trio: { mr: "ज्ञान • विज्ञान • संघटन", en: "Knowledge • Science • Unity" },
  tagline: {
    // from the Chhatrapati Sambhajinagar district poster
    mr: "ज्ञानातून दिशा, विज्ञानातून प्रगती, संघटनातून समृद्धी",
    en: "Direction through knowledge, progress through science, prosperity through unity",
  },
  closingLine: {
    mr: "PBFA महाराष्ट्र राज्य – शेतकऱ्यांसाठी, शेतकऱ्यांकडून, शेतकऱ्यांच्या प्रगतीसाठी!",
    en: "PBFA Maharashtra State – for farmers, by farmers, for farmers' progress!",
  },

  contact: {
    // CONFIRM: spelling "maharastra" (without the second "h") is exactly as supplied.
    email: "pbfamaharastra@gmail.com",
    instagram: { handle: "@pbfa_maharashtra_official", url: "https://www.instagram.com/pbfa_maharashtra_official/" },
    youtube: { handle: "PBFA Maharastra", url: "https://www.youtube.com/@progresivebreddersfarmerassoci" },
    phone: "9518797233", // shown on the Contact page and in the footer
    whatsapp: "9518797233", // floating WhatsApp button on every page (null hides it)
    // As printed on the certificate PBFA supplied. Marathi is a transliteration.
    address: {
      en: "At Post Nimgaonjaali, Ashvi Bk, Tal. Sangamner, Dist. Ahilyanagar, Maharashtra 413714",
      mr: "मु. पो. निमगावजाळी, आश्वी बु., ता. संगमनेर, जि. अहिल्यानगर, महाराष्ट्र 413714",
    },
  },

  membership: {
    feeInr: 1100,
    feeLabel: "₹1,100",
    onlinePayment: true,  // true = visitors pay online. Only after LIVE Razorpay keys are in Supabase. Test at /membership?paytest=1
  },

  site: {
    url: "https://pbfamaharashtra.com",
  },
};
