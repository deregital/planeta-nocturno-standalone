import { RuleTester } from 'eslint';

import editionIsolationRule from '../../eslint/rules/edition-isolation.mjs';

const ruleTester = new RuleTester({
  languageOptions: { ecmaVersion: 2022, sourceType: 'module' },
});

const EXPO_SCREEN = 'src/app/(backoffice)/ed/expo/organization/page.tsx';

ruleTester.run('editions/no-cross-edition-import', editionIsolationRule, {
  valid: [
    {
      name: 'una edition usa lo suyo',
      filename: EXPO_SCREEN,
      code: `import { Menu } from '@/editions/expo/menu';`,
    },
    {
      name: 'una edition usa lo compartido',
      filename: EXPO_SCREEN,
      code: `import { EDITIONS } from '@/editions/registry'; import { Card } from '@/components/kit/card';`,
    },
    {
      name: 'el registro conoce a todas',
      filename: 'src/editions/registry.ts',
      code: `import { expo } from '@/editions/expo/definition'; import { fiestas } from '@/editions/fiestas/definition';`,
    },
    {
      name: 'los armazones conocen a todas',
      filename: 'src/editions/shells.tsx',
      code: `const Shell = dynamic(() => import('@/editions/expo/ExpoShell'));`,
    },
    {
      name: 'una carpeta con nombre parecido no es una edition',
      filename: 'src/components/header/Header.tsx',
      code: `import { x } from '@/components/fiestas/x'; import y from 'ed/expo/y';`,
    },
  ],
  invalid: [
    {
      name: 'una edition importa de otra',
      filename: EXPO_SCREEN,
      code: `import { Menu } from '@/editions/fiestas/menu';`,
      errors: [{ messageId: 'otherEdition' }],
    },
    {
      name: 'también con rutas de Windows',
      filename: 'src\\editions\\expo\\menu.ts',
      code: `export { Menu } from '@/editions/fiestas/menu';`,
      errors: [{ messageId: 'otherEdition' }],
    },
    {
      name: 'una edition importa la pantalla de otra',
      filename: 'src/editions/expo/menu.ts',
      code: `const page = import('@/app/(client)/ed/fiestas/event/page');`,
      errors: [{ messageId: 'otherEdition' }],
    },
    {
      name: 'el código compartido importa de una edition',
      filename: 'src/components/header/Header.tsx',
      code: `export * from '@/editions/expo/menu';`,
      errors: [{ messageId: 'shared' }],
    },
  ],
});

console.log('editions/no-cross-edition-import: ok');
