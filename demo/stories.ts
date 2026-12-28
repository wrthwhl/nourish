// The stories a visitor can try. The start page, the texts for AI agents and the links into the app all come from here.
// Say what the person wants, never which button to tap: whether that is found is what we want to know.
export type Story = {
  id: string;
  title: string;
  /** Who is there and what is going on. */
  situation: string;
  /** What to get done. */
  goal: string;
  /** How a reviewer can tell that it worked. */
  done: string;
  /** Where the app opens. {today} and {tomorrow} are filled in. */
  path: string;
  /** Meals of today already eaten when it starts. */
  ate: string[];
  questions: string[];
};

export const STORIES: Story[] = [
  {
    id: 'dinner', title: "What's for dinner?", path: '/', ate: ['breakfast', 'coffee', 'lunch', 'snack'],
    situation: 'You come home from training in the evening. Dinner is planned, and parts of it are already cooked.',
    goal: 'Find out what to eat and what is left to do for it. Go through the cooking steps, then record that you ate it.',
    done: 'Dinner counts as eaten and the energy of the day has gone up.',
    questions: ['How long did it take until you knew what to do first?', 'Was it clear what is cooked fresh and what only gets warm?', 'Did anything in the cooking steps slow you down?'],
  },
  {
    id: 'other', title: 'I ate something else', path: '/', ate: ['breakfast', 'coffee'],
    situation: 'You ate out and did not have the planned lunch. At home you also had 150 g of quark.',
    goal: 'Make today show what really happened: the planned lunch was not eaten, the quark was. For the lunch outside a rough guess is enough.',
    done: 'The planned lunch no longer counts, the quark and your guess do.',
    questions: ['Where did you look first?', 'Do you trust the numbers for the day now? Why, or why not?', 'What did you expect that was not there?'],
  },
  {
    id: 'chili', title: 'The chili has to go', path: '/', ate: ['breakfast', 'coffee', 'lunch', 'snack'],
    situation: 'There is chili in the fridge that does not keep much longer. The app suggests to have it tonight.',
    goal: 'Understand what would change and decide. Then change your mind and go back.',
    done: 'You saw the day before and after, and the plan is what you decided last.',
    questions: ['Was it clear what you would agree to?', 'Did you see why it was suggested?', 'Was it easy to go back?'],
  },
  {
    id: 'shop', title: 'At the shop', path: '/shopping', ate: ['breakfast', 'coffee', 'lunch'],
    situation: 'You are in the supermarket with one hand free. The app has worked out what is missing for the planned meals.',
    goal: 'Put three things in your basket. For one of them, whichever you like, the pack is bigger than what you need. Then pay and put everything away at home.',
    done: 'The three things are off the list and in the pantry, one of them with the bigger amount.',
    questions: ['Did you know why each thing is on the list?', 'What happened between the basket and the pantry, in your own words?', 'Would you use this instead of your own list? Why?'],
  },
  {
    id: 'prep', title: 'Cook once, eat all week', path: '/stock', ate: ['breakfast', 'coffee', 'lunch'],
    situation: 'You have two hours and want to cook for several days.',
    goal: 'Cook something the plan needs, or a pot of lentils if it needs nothing. The scales say 420 g at the end. Put it away in two boxes.',
    done: 'Two new boxes are in the pantry, with a date to eat them by.',
    questions: ['Was it clear why the app wants the cooked weight?', 'Which step would you have skipped in real life?', 'What would you like to know about the boxes later?'],
  },
  {
    id: 'smaller', title: 'Not that hungry', path: '/meal/{tomorrow}-lunch', ate: ['breakfast', 'coffee', 'lunch'],
    situation: 'Tomorrow you want less for lunch, and you do not want to work out the amounts yourself.',
    goal: 'Ask Claude for a smaller lunch and decide what to do with the answer.',
    done: 'Claude has answered, you saw what it does to the day, and you accepted or declined it.',
    questions: ['Did you see what is only a suggestion and what is saved?', 'What would you have asked instead?', 'What would make you trust it more, or less?'],
  },
];

/** Asked after all stories. */
export const OVERALL = ['What is this app for, in one sentence?', 'What is the best thing about it?', 'What is the first thing you would change?', 'Which word or number did you not understand?'];

/** What is different here from the real app. */
export const LIMITS = [
  'Everything runs in your browser. Nothing you do is sent anywhere, and nobody else sees it.',
  'The kitchen, the people and all numbers are made up. Each story starts with a fresh kitchen.',
  'Claude is made up too: it suggests half of what is weighed in a meal, or logs a food at home when you name it with an amount, such as "150 g quark". So judge how it is shown, not what it says.',
  'The app goes by the real time. If it is morning where you are, treat an evening story as if it were evening, and leave times empty.',
  'No speech, no reminders and no notifications. Those need the real app.',
  'It is made for one person with a phone, so a narrow window (about 390 × 844) shows it best.',
];
