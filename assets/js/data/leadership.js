/* =========================================================
   State committee – names, posts and ORDER exactly as in PBFA's signed
   list ("उपस्थित सदस्य व स्वाक्षरी", scan of 2026-12-20).
   CONFIRM: English spellings of names are transliterations.
   To add a photo: save a square JPEG (480×480) in assets/images/leadership/
   and add  photo: "assets/images/leadership/<file>.jpg"  to the person.
   `initial` is shown until there is a photo.
   ========================================================= */
export const stateOfficeBearers = [
  { initial: "सं", role: { mr: "अध्यक्ष", en: "President" }, name: { mr: "श्री. संजय शिवाजी सालगुडे", en: "Shri. Sanjay Shivaji Salgude" }, photo: "assets/images/leadership/sanjay-salgude.jpg" },
  { initial: "नि", role: { mr: "उपाध्यक्ष", en: "Vice President" }, name: { mr: "श्री. निलेश काशिनाथ दहे", en: "Shri. Nilesh Kashinath Dahe" }, photo: "assets/images/leadership/nilesh-dahe.jpg" },
  { initial: "रा", role: { mr: "सचिव", en: "Secretary" }, name: { mr: "श्री. रामनाथ विष्णु वदक", en: "Shri. Ramnath Vishnu Vadak" }, photo: "assets/images/leadership/ramnath-vadak.jpg" },
  { initial: "ह", role: { mr: "सहसचिव", en: "Joint Secretary" }, name: { mr: "श्री. हरेश चंद्रकांत येडे", en: "Shri. Haresh Chandrakant Yede" }, photo: "assets/images/leadership/haresh-yede.jpg" },
  { initial: "वा", role: { mr: "खजिनदार", en: "Treasurer" }, name: { mr: "श्री. वामन इंद्रजीत गायकवाड", en: "Shri. Vaman Indrajit Gaikwad" }, photo: "assets/images/leadership/vaman-gaikwad.jpg" },
];

const member = { mr: "सदस्य", en: "Member" };
export const stateMembers = [
  { initial: "ह", role: member, name: { mr: "श्री. हनुमान सुग्रीव पेचे", en: "Shri. Hanuman Sugriv Peche" }, photo: "assets/images/leadership/hanuman-peche.jpg" },
  { initial: "म", role: member, name: { mr: "श्री. महादेव विश्वनाथ घुगे", en: "Shri. Mahadev Vishwanath Ghuge" }, photo: "assets/images/leadership/mahadev-ghuge.jpg" },
  { initial: "प्र", role: member, name: { mr: "श्री. प्रमोद महादेव भिलारे", en: "Shri. Pramod Mahadev Bhilare" }, photo: "assets/images/leadership/pramod-bhilare.jpg" },
  { initial: "बा", role: member, name: { mr: "श्री. बाबासाहेब भाऊसाहेब पवार", en: "Shri. Babasaheb Bhausaheb Pawar" }, photo: "assets/images/leadership/babasaheb-pawar.jpg" },
  { initial: "ग", role: member, name: { mr: "श्री. गजानन शेवाळे", en: "Shri. Gajanan Shevale" }, photo: "assets/images/leadership/gajanan-shevale.jpg" },
  { initial: "चं", role: member, name: { mr: "डॉ. चंदन विनायक संभेराव", en: "Dr. Chandan Vinayak Sambherao" }, photo: "assets/images/leadership/chandan-sambherao.jpg" },
  { initial: "अ", role: member, name: { mr: "श्री. अशोक बाळू हाके", en: "Shri. Ashok Balu Hake" }, photo: "assets/images/leadership/ashok-hake.jpg" },
  { initial: "प्र", role: member, name: { mr: "श्री. प्रविण अशोक जाधव", en: "Shri. Pravin Ashok Jadhav" }, photo: "assets/images/leadership/pravin-jadhav.jpg" },
];

/* District chapters – from the Chhatrapati Sambhajinagar district poster. */
export const districtChapters = [
  {
    id: "chhatrapati-sambhajinagar",
    district: { mr: "छत्रपती संभाजीनगर जिल्हा", en: "Chhatrapati Sambhajinagar District" },
    poster: "assets/images/posters/sambhajinagar-district-poster.jpg",
    posterThumb: "assets/images/posters/sambhajinagar-district-poster-480.jpg",
    members: [
      { initial: "यो", role: { mr: "अध्यक्ष", en: "President" }, name: { mr: "श्री योगेश चव्हाण", en: "Shri Yogesh Chavan" }, phone: "9049241321" },
      { initial: "र", role: { mr: "उपाध्यक्ष", en: "Vice President" }, name: { mr: "श्री रघुनाथ चव्हाण", en: "Shri Raghunath Chavan" }, phone: "9890000629" },
      // CONFIRM: surname read from the poster as "बाघ"
      { initial: "शु", role: { mr: "उपाध्यक्ष", en: "Vice President" }, name: { mr: "श्री शुभम बाघ", en: "Shri Shubham Bagh" }, phone: "8698927769" },
    ],
  },
];
