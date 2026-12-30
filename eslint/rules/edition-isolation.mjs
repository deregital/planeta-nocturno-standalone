// Coincide con EDITION_IDS (src/editions/types.ts): lo cuida tests/editions.test.ts.
export const EDITION_FOLDERS = [
  'todo',
  'expo',
  'fiestas',
  'simplificado',
  'egresados',
];

const folders = EDITION_FOLDERS.join('|');
// Lo propio de cada edition: `src/editions/<edition>/` y `src/app/**/ed/<edition>/`.
const OWNED_PATH = new RegExp(
  `(?:^|/)(?:editions|app/(?:[^/]+/)*ed)/(${folders})(?:/|$)`,
);
// Los únicos archivos compartidos que conocen a cada edition.
const REGISTRY = /(?:^|\/)src\/editions\/(?:registry\.ts|shells\.tsx)$/;

function editionOf(path) {
  return OWNED_PATH.exec(path)?.[1] ?? null;
}

const rule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Lo propio de una edition no se importa desde otra ni desde el código compartido',
    },
    schema: [],
    messages: {
      otherEdition:
        "'{{from}}' no puede importar de '{{to}}'. Si las dos lo necesitan, va a components/kit o a features.",
      shared:
        "El código compartido no puede importar de la edition '{{to}}'. Pasalo por src/editions/registry.ts.",
    },
  },
  create(context) {
    const filename = context.filename.replaceAll('\\', '/');
    if (REGISTRY.test(filename)) return {};
    const from = editionOf(filename);

    function check(source) {
      if (typeof source?.value !== 'string') return;
      if (!source.value.startsWith('@/')) return;
      const to = editionOf(source.value.slice(2));
      if (!to || to === from) return;
      context.report({
        node: source,
        messageId: from ? 'otherEdition' : 'shared',
        data: { from, to },
      });
    }

    return {
      ImportDeclaration: (node) => check(node.source),
      ExportNamedDeclaration: (node) => check(node.source),
      ExportAllDeclaration: (node) => check(node.source),
      ImportExpression: (node) => check(node.source),
    };
  },
};

export default rule;
