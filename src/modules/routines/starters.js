const steps = (...titles) => titles.map((t) => (Array.isArray(t) ? { title: t[0], link: t[1] } : { title: t }));
const daily = { freq: 'daily', interval: 1, weekdays: [], dates: [], until: null };
const weekly = (...weekdays) => ({ ...daily, freq: 'weekly', weekdays });
/** Suggested routines, added only when the person asks for them. */
export const STARTERS = {
  beauty: [
    { name: 'Morning skincare', category: 'Skincare', startTime: '07:30', recurrence: daily, steps: steps('Face wash', 'Moisturizer', 'Sunscreen') },
    { name: 'Reapply sunscreen', category: 'Sunscreen', startTime: '13:00', recurrence: daily, steps: [] },
    { name: 'Night skincare', category: 'Skincare', startTime: '21:30', recurrence: daily, steps: steps('Cleanse face', 'Moisturizer', 'Night treatment') },
    { name: 'Hair wash', category: 'Haircare', startTime: '08:00', recurrence: weekly(3, 0), steps: [] },
    { name: 'Hair oiling', category: 'Haircare', startTime: '20:00', recurrence: weekly(6), steps: [] },
    { name: 'Grooming', category: 'Grooming', startTime: '10:00', recurrence: weekly(0), steps: steps('Trim nails', 'Shave or trim') },
  ],
  night: [{
    name: 'Night routine', category: 'Evening', startTime: '21:00', recurrence: daily,
    steps: steps(["Check tomorrow's schedule", '/planner?view=week'], ["Select tomorrow's outfit", '/outfits'], 'Iron shirt and trousers', 'Prepare shoes', 'Prepare bag', ['Check interview documents', '/career/interviews'], 'Charge devices', 'Organize workspace', 'Complete night skincare', 'Set alarm', 'Prepare for sleep'),
  }],
};
