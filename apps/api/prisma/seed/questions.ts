/** The questions of the demo exams. */

export interface DemoQuestion {
  type: 'mcq' | 'true_false' | 'fill_blank';
  stem: string;
  options: { id: string; text: string }[] | boolean[];
  /** Null: the teacher still has to choose the answer. */
  correct: { optionId: string } | { value: boolean } | { accepted: string[] } | null;
  imported?: boolean;
}

/** A question in a finished session, with how its students did. */
export interface DemoResultQuestion extends DemoQuestion {
  /** How likely a student is to miss it, from 0 to 1. */
  difficulty: number;
  /** The most common wrong answer. */
  wrong: { optionId: string } | { value: boolean } | { text: string };
}

const optionId = (index: number) => `o${index + 1}`;

const choice = (stem: string, texts: string[], correct: number | null): DemoQuestion => ({
  type: 'mcq',
  stem,
  options: texts.map((text, index) => ({ id: optionId(index), text })),
  correct: correct === null ? null : { optionId: optionId(correct) },
});

const trueFalse = (stem: string, value: boolean): DemoQuestion => ({
  type: 'true_false',
  stem,
  options: [true, false],
  correct: { value },
});

const blank = (stem: string, ...accepted: string[]): DemoQuestion => ({
  type: 'fill_blank',
  stem,
  options: [],
  correct: { accepted },
});

const imported = (question: DemoQuestion): DemoQuestion => ({ ...question, imported: true });

/** `wrong` is an option index, or the text typed for a blank. Not needed for true/false. */
function result(
  difficulty: number,
  question: DemoQuestion,
  wrong?: number | string,
): DemoResultQuestion {
  const { correct } = question;
  if (correct && 'value' in correct) {
    return { ...question, difficulty, wrong: { value: !correct.value } };
  }
  if (typeof wrong === 'number') {
    return { ...question, difficulty, wrong: { optionId: optionId(wrong) } };
  }
  if (typeof wrong === 'string') return { ...question, difficulty, wrong: { text: wrong } };
  throw new Error(`Give a wrong answer for: ${question.stem}`);
}

export const DATA_STRUCTURES: DemoResultQuestion[] = [
  result(
    0.05,
    choice(
      'Which data structure follows the Last-In, First-Out (LIFO) principle?',
      ['Queue', 'Stack', 'Linked list', 'Binary tree'],
      1,
    ),
    0,
  ),
  result(
    0.1,
    trueFalse('In a binary search tree, every left child is smaller than its parent.', true),
  ),
  result(
    0.35,
    choice(
      'What is the worst-case time to search an unbalanced BST?',
      ['O(1)', 'O(log n)', 'O(n)', 'O(n log n)'],
      2,
    ),
    1,
  ),
  result(
    0.52,
    choice(
      'Which traversal visits the nodes of a BST in ascending order?',
      ['Pre-order', 'In-order', 'Post-order', 'Level-order'],
      1,
    ),
    0,
  ),
  result(0.3, blank('A tree with n nodes has exactly _____ edges.', 'n - 1', 'n-1'), 'n'),
  result(
    0.3,
    blank('The time complexity of binary search on a sorted array is O(_____).', 'log n', 'logn'),
    'n',
  ),
  result(0.37, trueFalse('A heap is always a binary search tree.', false)),
  result(
    0.2,
    choice(
      'Which data structure does breadth-first search use?',
      ['Stack', 'Queue', 'Heap', 'Hash table'],
      1,
    ),
    0,
  ),
  result(
    0.66,
    blank(
      'The height of a complete binary tree with n nodes grows in proportion to _____.',
      'log n',
      'logn',
      'log2 n',
    ),
    'n/2',
  ),
  result(
    0.15,
    trueFalse('Inserting at the head of a singly linked list takes constant time.', true),
  ),
  result(
    0.4,
    choice(
      'Which of these sorting algorithms is stable?',
      ['Quick sort', 'Heap sort', 'Merge sort', 'Selection sort'],
      2,
    ),
    0,
  ),
  result(
    0.43,
    choice(
      'What is the average time to look up a key in a hash table?',
      ['O(1)', 'O(log n)', 'O(n)', 'O(n²)'],
      0,
    ),
    1,
  ),
  result(
    0.15,
    choice(
      'Which element is at the root of a min-heap?',
      ['The largest', 'The smallest', 'The median', 'The last one inserted'],
      1,
    ),
    0,
  ),
  result(0.25, trueFalse('A stack can be built from two queues.', true)),
  result(
    0.3,
    blank('When two keys hash to the same slot, it is called a _____.', 'collision'),
    'overflow',
  ),
];

export const CALCULUS: DemoQuestion[] = [
  choice('What is ∫ 2x dx?', ['x² + C', '2x² + C', '2 + C', 'x + C'], 0),
  choice('What is ∫ eˣ dx?', ['xeˣ + C', 'eˣ + C', 'eˣ⁺¹ + C', 'ln x + C'], 1),
  choice('What is ∫ 1/x dx?', ['−1/x² + C', 'x + C', 'ln|x| + C', 'eˣ + C'], 2),
  choice('What is ∫ cos x dx?', ['sin x + C', '−sin x + C', 'cos x + C', '−cos x + C'], 0),
  choice('What is ∫ sec² x dx?', ['sec x + C', 'cot x + C', 'sin x + C', 'tan x + C'], 3),
  choice(
    'Which formula is integration by parts?',
    ['∫ u dv = uv − ∫ v du', '∫ u dv = uv + ∫ v du', '∫ u dv = u − v', '∫ u dv = u′v′'],
    0,
  ),
  blank('The value of ∫ 3x² dx from 0 to 1 is _____.', '1'),
  blank('The value of ∫ sin x dx from 0 to π is _____.', '2'),
  blank('The value of ∫ 1/x dx from 1 to e is _____.', '1'),
  choice(
    'Which method suits ∫ xeˣ dx best?',
    ['Partial fractions', 'Integration by parts', 'Trigonometric substitution', 'Long division'],
    1,
  ),
  choice(
    'Which substitution suits ∫ √(a² − x²) dx?',
    ['x = a tan θ', 'x = a sec θ', 'x = a sin θ', 'x = eᶿ'],
    2,
  ),
  choice(
    'What is ∫ 1/(1 + x²) dx?',
    ['ln(1 + x²) + C', 'arctan x + C', 'arcsin x + C', 'tan x + C'],
    1,
  ),
  trueFalse('The harmonic series Σ 1/n converges.', false),
  trueFalse('The series Σ 1/n² converges.', true),
  choice(
    'For |r| < 1, what is the sum of a + ar + ar² + …?',
    ['a/(1 + r)', 'a/(1 − r)', 'ar/(1 − r)', '1/(a − r)'],
    1,
  ),
  blank('The sum 1 + 1/2 + 1/4 + 1/8 + … equals _____.', '2'),
  choice(
    'The ratio test shows a series converges absolutely when the limit of |aₙ₊₁/aₙ| is…',
    ['less than 1', 'equal to 1', 'greater than 1', 'any finite number'],
    0,
  ),
  trueFalse('If the terms of a series tend to 0, the series always converges.', false),
  blank('The radius of convergence of Σ xⁿ is _____.', '1'),
  choice('Which is the Maclaurin series of eˣ?', ['Σ xⁿ', 'Σ xⁿ/n', 'Σ xⁿ/n!', 'Σ n!xⁿ'], 2),
  choice(
    'y = f(x) on [a, b] is rotated about the x-axis. Which integral gives the volume?',
    ['∫ f(x) dx', '2π ∫ f(x) dx', 'π ∫ [f(x)]² dx', 'π ∫ f(x) dx'],
    2,
  ),
  blank('The value of ∫ 1/x² dx from 1 to ∞ is _____.', '1'),
  trueFalse('The integral of 1/x from 1 to ∞ converges.', false),
  blank('The average value of f(x) = x on [0, 4] is _____.', '2'),
  choice(
    'f is continuous and F(x) = ∫ f(t) dt from 0 to x. What is F′(x)?',
    ['f(x)', 'f′(x)', 'f(x) − f(0)', 'F(x)'],
    0,
  ),
  choice(
    'Which form is the partial fraction decomposition of 1/(x² − 1)?',
    ['A/x + B/x²', 'A/(x − 1) + B/(x + 1)', 'A/(x² − 1) + B', 'Ax + B/(x + 1)'],
    1,
  ),
  trueFalse('The integral of a continuous odd function from −a to a is 0.', true),
  choice('For which p does Σ 1/nᵖ converge?', ['p > 1', 'p = 1', 'p < 1', 'Every p'], 0),
  choice(
    'Which integral gives the arc length of y = f(x) on [a, b]?',
    ['∫ √(1 + f(x)) dx', '∫ √(1 + [f′(x)]²) dx', '∫ [f′(x)]² dx', '∫ (1 + f′(x)) dx'],
    1,
  ),
  trueFalse('The alternating harmonic series converges.', true),
];

export const ECONOMICS: DemoQuestion[] = [
  choice(
    'Which problem does economics study first of all?',
    ['Scarcity', 'Taxation', 'Banking', 'Advertising'],
    0,
  ),
  blank(
    'The value of the best alternative you give up is the _____ cost.',
    'opportunity',
    'opportunity cost',
  ),
  choice(
    'Other things equal, what happens when the price of a good rises?',
    [
      'Quantity demanded rises',
      'Quantity demanded falls',
      'Demand shifts right',
      'Supply shifts left',
    ],
    1,
  ),
  trueFalse('A price ceiling below the equilibrium price causes a shortage.', true),
  choice(
    'Incomes rise. What happens to the demand for a normal good?',
    ['It falls', 'It does not change', 'It rises', 'It becomes zero'],
    2,
  ),
  choice(
    'Price elasticity of demand is the % change in quantity demanded divided by…',
    ['the % change in income', 'the % change in price', 'the % change in supply', 'total revenue'],
    1,
  ),
  trueFalse('A perfectly inelastic demand curve is vertical.', true),
  blank('GDP stands for gross _____ product.', 'domestic'),
  choice('How many sellers does a monopoly have?', ['None', 'One', 'A few', 'Very many'], 1),
  choice(
    'What is inflation?',
    [
      'A rise in the general price level',
      'A rise in output',
      'A fall in unemployment',
      'A fall in interest rates',
    ],
    0,
  ),
  trueFalse(
    'Tea and coffee are substitutes. If tea becomes dearer, demand for coffee falls.',
    false,
  ),
  choice(
    'What is marginal cost?',
    [
      'Total cost divided by output',
      'The cost of one more unit',
      'The cost of renting a factory',
      'Price minus average cost',
    ],
    1,
  ),
  choice(
    'Firms in perfect competition are…',
    ['price makers', 'price takers', 'price leaders', 'monopolists'],
    1,
  ),
  blank('At equilibrium, quantity supplied equals quantity _____.', 'demanded'),
  choice(
    'How does a central bank usually fight high inflation?',
    ['It raises interest rates', 'It cuts interest rates', 'It prints money', 'It cuts taxes'],
    0,
  ),
  trueFalse('In the short run, fixed costs change with output.', false),
  choice(
    'Which of these is closest to a pure public good?',
    ['A bus ticket', 'A sandwich', 'Street lighting', 'A phone'],
    2,
  ),
  choice(
    'A firm maximises profit where marginal revenue equals…',
    ['average cost', 'fixed cost', 'marginal cost', 'zero'],
    2,
  ),
  blank('Unemployment while moving between jobs is called _____ unemployment.', 'frictional'),
  trueFalse('A point inside the production possibility frontier is inefficient.', true),
];

export const CHEMISTRY: DemoQuestion[] = [
  imported(
    choice('Which functional group defines an alcohol?', ['–OH', '–COOH', '–NH₂', '–CHO'], 0),
  ),
  // No answer key in the paper, so the Publish checklist has something to show.
  imported(
    choice('What is the hybridisation of carbon in ethene?', ['sp', 'sp²', 'sp³', 'sp³d'], null),
  ),
  imported(trueFalse('Benzene is an aromatic compound.', true)),
  imported(blank('The general formula of alkanes is CₙH__.', '2n+2', '2n + 2')),
  choice('Which functional group defines a carboxylic acid?', ['–OH', '–COOH', '–NH₂', '–CHO'], 1),
  blank('The simplest alkane is _____.', 'methane', 'CH4'),
  trueFalse('An alkene has at least one carbon–carbon double bond.', true),
  choice(
    'Structural isomers have the same…',
    ['boiling point', 'molecular formula', 'functional groups', 'shape'],
    1,
  ),
  blank('A molecule of ethanol has _____ carbon atoms.', '2', 'two'),
  trueFalse('An SN2 reaction happens in two steps.', false),
  choice(
    'Which reagent is used to test for a C=C double bond?',
    ['Bromine water', 'Limewater', 'Litmus', 'Brine'],
    0,
  ),
  blank('An alcohol and a carboxylic acid react to form an _____ and water.', 'ester'),
];
