import type { Channel } from './db';

/**
 * Seeded inbox for the demo shop: a realistic day of Studio Meera's messages, across
 * every intent and difficulty, in English, Hinglish and Hindi, typos included. Fictional
 * customers. `gap` is seconds after the previous message at 1x speed.
 */
export interface DemoMessage {
  id: string;
  customer: string;
  handle: string;
  channel: Channel;
  text: string;
  gap: number;
}

type Row = [customer: string, handle: string, channel: Channel, gap: number, text: string];

const ROWS: Row[] = [
  ['Priya Sharma', '@priya.wears', 'instagram', 0, 'Hi! Is the indigo kurta available in M?'],
  ['Ananya Iyer', '@ananya.iyer', 'instagram', 4, 'how much is the palazzo set?'],
  [
    'Rohit Mehra',
    '+91 98201 44312',
    'whatsapp',
    5,
    'Hello, I ordered the Chanderi Anarkali for my sister and it arrived with the stitching torn near the sleeve. Her engagement is on Saturday. I want a refund or a replacement before then, this is really disappointing.',
  ],
  [
    'Kavya Reddy',
    '@kavyaa.r',
    'instagram',
    4,
    'Do you do cash on delivery to Pune? And how long will delivery take?',
  ],
  ['Simran Kaur', '@simran.k', 'instagram', 6, 'dupatta kitne ka hai?'],
  [
    'Neha Gupta',
    'neha.gupta@example.com',
    'email',
    5,
    'Hi team, I usually wear a 36 bust. Which size should I take in the Chanderi Anarkali? Also does the colour fade after washing?',
  ],
  [
    'Aditi Joshi',
    '@aditi.joshi',
    'instagram',
    4,
    'love love love the new block print kurtas!! 😍 do u ship to jaipur',
  ],
  [
    'Growth Hub',
    '@growth.hub.official',
    'instagram',
    5,
    'Get 10k real followers in 24 hours! DM for promo package, 50% off today only',
  ],
  ['Meghna Das', '+91 90072 11893', 'whatsapp', 6, 'Is the Cotton Palazzo Set machine washable?'],
  [
    'Farhan Ali',
    '@farhan.ali',
    'instagram',
    5,
    'I want to cancel my order #4471, I ordered the wrong colour by mistake',
  ],
  ['Isha Malhotra', '@isha.m', 'instagram', 4, 'is XL available in indigo kurta'],
  ['Pooja Nair', '@poojanair', 'instagram', 5, 'Hi, what is the price of the anarkali?'],
  [
    'Deepika Singh',
    '+91 98111 70245',
    'whatsapp',
    6,
    'Bhai mera order kab tak aayega? Delhi mein hoon, 3 din ho gaye',
  ],
  ['Sneha Kulkarni', '@sneha.kulkarni', 'instagram', 4, 'Do you have the dupatta in stock?'],
  [
    'Anjali Menon',
    '+91 98470 55120',
    'whatsapp',
    5,
    'Hi, I want the indigo kurta in L. Please send it to Flat 302, Sai Residency, Andheri East, Mumbai 400069. You can call me on 98470 55120 before delivery.',
  ],
  [
    'Arjun Kapoor',
    'arjun.k@example.com',
    'email',
    6,
    'Hello, I would like to order 25 kurtas for my office team for Diwali. Can you do custom colours and a bulk discount? We need them by the 20th. Also can you add our logo embroidery?',
  ],
  [
    'Riya Bansal',
    '@riya.bansal',
    'instagram',
    5,
    'my waist is 31, which size palazzo shud i order?',
  ],
  [
    'Tanvi Shah',
    '@tanvi.shah',
    'instagram',
    4,
    'Hiii does the indigo colour bleed?? scared to wash it lol',
  ],
  [
    'Lakshmi Menon',
    '+91 94470 22311',
    'whatsapp',
    6,
    'मुझे अनारकली का L साइज़ चाहिए। क्या कैश ऑन डिलीवरी है?',
  ],
  ['Zoya Khan', '@zoya.k', 'instagram', 5, 'returns allowed?'],
  [
    'Vikram Rao',
    '@vikram.rao',
    'instagram',
    5,
    'This is the worst shopping experience. Paid 2 weeks back, no delivery, no reply to my DMs. If I dont get my money back by tomorrow I am filing a consumer court complaint.',
  ],
  ['Nisha Verma', '@nisha.verma', 'instagram', 4, 'Hi! Is shipping free?'],
  ['Kritika Agarwal', '+91 99873 50018', 'whatsapp', 5, 'kurta S size milega?'],
  [
    'Shreya Pillai',
    'shreya.p@example.com',
    'email',
    6,
    'Hello, three questions: 1) do you ship to Nagpur, 2) can I pay by UPI, 3) can I exchange the size if it does not fit?',
  ],
  [
    'Mahima Chawla',
    '@mahima.c',
    'instagram',
    4,
    'thank you so much, the kurta is beautiful and fits perfectly!',
  ],
  [
    'Divya Prakash',
    '@divya.prakash',
    'instagram',
    5,
    'what fabric is the dupatta? and how long is it',
  ],
  [
    'Sameer Joshi',
    '+91 98670 33120',
    'whatsapp',
    5,
    'Received the palazzo set but the colour looks quite different from the photo. Can I exchange it for another colour?',
  ],
  ['Aarti Saxena', '@aarti.s', 'instagram', 4, 'how much for kurta + dupatta together'],
  ['Bhavna Thakur', '@bhavna.t', 'instagram', 5, 'Anarkali M size kab aayega wapas stock mein?'],
  [
    'Nikita Bose',
    'nikita.bose@example.com',
    'email',
    6,
    'Hi, I am getting married in December and would love a custom Chanderi Anarkali in maroon with a longer flare. Is that something you do, and how long would it take?',
  ],
  ['Rashmi Patil', '@rashmi.patil', 'instagram', 4, 'hi is the palazo set availble in L'],
  ['Kunal Bhatt', '@kunalbhatt', 'instagram', 5, 'Do you deliver to Chennai? How many days?'],
  ['Payal Jain', '+91 97690 12245', 'whatsapp', 5, 'COD hai kya?'],
  ['Tara Sethi', '@tara.sethi', 'instagram', 4, 'Which size is a 38 bust in the kurta?'],
  [
    'Gaurav Mishra',
    '@gaurav.m',
    'instagram',
    6,
    'I was charged twice for the same order. This looks like fraud. I have raised a chargeback with my bank.',
  ],
  ['Ira Banerjee', '@ira.banerjee', 'instagram', 4, 'Is the kurta true to size?'],
  ['Mitali Roy', '@mitali.roy', 'instagram', 5, 'can i iron the chanderi on high heat?'],
  [
    'Harpreet Gill',
    '+91 98140 66021',
    'whatsapp',
    5,
    'नमस्ते, मेरा पार्सल अभी तक नहीं आया। ऑर्डर नंबर 4502 है। कृपया बताइए कब तक आएगा?',
  ],
  ['Sana Qureshi', '@sana.q', 'instagram', 4, 'how long does dispatch take'],
  [
    'Juhi Arora',
    '@juhi.arora',
    'instagram',
    5,
    'hey can u tell me the price of indigo kurta in XL',
  ],
  [
    'Abhishek Tiwari',
    'abhishek.t@example.com',
    'email',
    6,
    'Hi, the dupatta I bought last week has a small hole in it. Photos attached. What can be done?',
  ],
  ['Rhea Dsouza', '@rhea.dsouza', 'instagram', 4, 'ur stuff is so pretty, do u have a size chart?'],
  [
    'Manisha Yadav',
    '+91 93222 81107',
    'whatsapp',
    5,
    'Kurta ka colour wash ke baad fade hota hai kya?',
  ],
  [
    'Collab Studio',
    '@collab.studio.in',
    'instagram',
    5,
    'Hey! We love your page. Collab? We promote brands to 200k followers, DM for rates 💯',
  ],
  [
    'Ankita Sen',
    '@ankita.sen',
    'instagram',
    4,
    'Do you have any other colours in the palazzo set?',
  ],
  [
    'Prakash Iyer',
    '+91 98450 91234',
    'whatsapp',
    6,
    'My wife ordered the anarkali in S but she needs M. Can we exchange? Order 4519. Her function is next Friday, will it reach Bengaluru by then?',
  ],
  ['Swati Pandey', '@swati.pandey', 'instagram', 4, 'is cod extra charge?'],
  ['Komal Rathore', '@komal.r', 'instagram', 5, 'hip 39, which palazzo size?'],
  ['Yamini Rao', '@yamini.rao', 'instagram', 4, 'can I pay with UPI?'],
  [
    'Sonal Ghosh',
    'sonal.ghosh@example.com',
    'email',
    6,
    'Hello, my order was delivered to the wrong address and the courier says it was handed over. I need this resolved, I paid ₹2,499 for it.',
  ],
  [
    'Ritu Saini',
    '@ritu.saini',
    'instagram',
    4,
    'Hi, just wanted to say the indigo kurta is my new favourite. Ordering another one soon!',
  ],
];

export const DEMO_MESSAGES: DemoMessage[] = ROWS.map(
  ([customer, handle, channel, gap, text], i) => ({
    id: `demo-${String(i + 1).padStart(2, '0')}`,
    customer,
    handle,
    channel,
    gap,
    text,
  }),
);
