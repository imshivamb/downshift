export interface Preset {
  label: string;
  level: 'easy' | 'medium' | 'hard';
  text: string;
}

export const PRESETS: Preset[] = [
  {
    label: 'Stock / size',
    level: 'easy',
    text: 'Hi! Is the indigo block-print kurta available in size M?',
  },
  {
    label: 'Price',
    level: 'easy',
    text: 'How much is the cotton palazzo set?',
  },
  {
    label: 'Delivery + COD',
    level: 'medium',
    text:
      'Hello, I placed an order yesterday for the palazzo set (order #4821). When will it reach ' +
      'Pune? Also, is cash on delivery available for my next order?',
  },
  {
    label: 'Size advice',
    level: 'medium',
    text:
      'I usually wear a 36 bust. Should I take M or L in the Chanderi Anarkali? ' +
      'And will the colour fade after washing?',
  },
  {
    label: 'Angry refund (Hinglish)',
    level: 'hard',
    text:
      'Ye kya bakwas hai?? Kurta ka colour photo se bilkul alag hai aur pehli wash mein hi silai ' +
      'khul gayi. Mujhe abhi ke abhi full refund chahiye warna main consumer court jaungi aur ' +
      'Instagram pe sabko bataungi. Order #5190.',
  },
  {
    label: 'Multi-question complaint',
    level: 'hard',
    text:
      "Hi, I'm really disappointed. I ordered the Anarkali in M and the palazzo set in L on the " +
      '3rd (order #5034). The Anarkali arrived in S instead of M, the palazzo set has not arrived ' +
      'at all even though tracking said delivered on the 9th, and I was charged ₹80 shipping ' +
      'even though my order was over ₹1,500. I need the Anarkali for a wedding on the 20th. Can ' +
      'you exchange it in time, find out where the palazzo set is, and refund the shipping ' +
      "charge? If you can't get the right size to me before the 20th I'd rather cancel " +
      'everything and get my money back. Also, is there someone I can call?',
  },
];
