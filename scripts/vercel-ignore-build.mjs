// Ignored Build Step de Vercel (vercel.json → ignoreCommand).
// Salir con 0 cancela el build; salir con 1 lo deja seguir.
//
// Todos los proyectos de Vercel conectados a este repo leen este archivo.
// Producción buildea siempre. En preview sólo buildean:
//   - planeta-nocturno-multitenant-1: cualquier rama.
//   - nuestros-tickets: sólo la rama dev.

const PREVIEW_RULES = {
  // planeta-nocturno-multitenant-1
  prj_KcJggURKtDh1OEEU33cNiZXlW8dn: () => true,
  // nuestros-tickets
  prj_WtqhJLvUGIDVWqEqX5HzYl6zovKw: (branch) => branch === 'dev',
};

const env = process.env.VERCEL_ENV;
const projectId = process.env.VERCEL_PROJECT_ID;
const branch = process.env.VERCEL_GIT_COMMIT_REF;

function decide() {
  if (env !== 'preview') return { build: true, reason: `entorno ${env}` };
  const rule = PREVIEW_RULES[projectId];
  if (!rule) return { build: false, reason: `proyecto ${projectId} sin previews` };
  if (!rule(branch)) {
    return { build: false, reason: `rama ${branch} no buildea preview en ${projectId}` };
  }
  return { build: true, reason: `preview de ${branch} en ${projectId}` };
}

const { build, reason } = decide();
console.log(`${build ? '✅ Build' : '🛑 Build cancelado'}: ${reason}`);
process.exit(build ? 1 : 0);
