// Revisa las plantillas y lo construido SIN tocar AWS. Lo llama publicar.sh.
//   node infra/revisar.mjs <prod|prueba> [carpeta construida]
// - Todo recurso lleva las etiquetas de Void Arcade y un nombre void-arcade-<entorno>-...
// - Las redirecciones, la CSP y HSTS de web.yaml coinciden con _redirects y _headers.
// - Las rutas con límite propio existen antes que la etapa (DependsOn).
// - Nada quedó en línea en el HTML (la CSP lo bloquearía).
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { crearRutas, CSP } from './cloudfront.mjs';

const [entorno = 'prod', dist = 'dist'] = process.argv.slice(2);
const fallas = [];
const exigir = (bien, texto) => bien || fallas.push(texto);

// Por tipo: propiedad con el nombre y cómo se etiqueta. null = AWS no lo permite.
// Un tipo nuevo falla aquí hasta que alguien decida su nombre y sus etiquetas.
const TIPOS = {
  'S3::Bucket': ['BucketName', 'Tags'],
  'S3::BucketPolicy': [null, null],
  'DynamoDB::Table': ['TableName', 'Tags'],
  'ResourceGroups::Group': ['Name', 'Tags'],
  'Budgets::Budget': ['BudgetName', 'ResourceTags'],
  'IAM::Role': ['RoleName', 'Tags'],
  'Logs::LogGroup': ['LogGroupName', 'Tags'],
  'Lambda::Function': ['FunctionName', 'Tags'],
  'Lambda::Permission': [null, null],
  'ApiGatewayV2::Api': ['Name', 'Tags'],
  'ApiGatewayV2::Integration': [null, null],
  'ApiGatewayV2::Route': [null, null],
  'ApiGatewayV2::Stage': [null, 'stack'], // $default no admite otro nombre
  'CloudFront::OriginAccessControl': ['Name', null],
  'CloudFront::Function': ['Name', 'Tags'],
  'CloudFront::ResponseHeadersPolicy': ['Name', null],
  'CloudFront::Distribution': ['Comment', 'Tags'],
};

for (const parte of ['datos', 'web']) {
  const yaml = readFileSync(join(import.meta.dirname, `${parte}.yaml`), 'utf8');
  console.log(`\nStack void-arcade-${entorno}-${parte}`);
  const recursos = yaml.split(/^Resources:\n/m)[1].split(/^\w/m)[0].split(/^  (?=\w+:)/m).slice(1);
  for (const texto of recursos) {
    const id = `${parte}.yaml ${/^\w+/.exec(texto)[0]}`;
    const tipo = /^    Type: AWS::(\S+)/m.exec(texto)?.[1];
    if (!TIPOS[tipo]) { fallas.push(`${id}: agrega ${tipo} a TIPOS en infra/revisar.mjs`); continue; }
    const [campo, etiquetas] = TIPOS[tipo];
    const nombre = campo && new RegExp(`\\b${campo}: !Sub '([^']+)'`).exec(texto)?.[1];
    if (campo) exigir(/^(\/aws\/(lambda|vendedlogs)\/)?void-arcade-\$\{Entorno\}-/.test(nombre), `${id}: ${campo} sin el prefijo void-arcade-<entorno>-`);
    if (etiquetas && etiquetas !== 'stack') {
      const t = texto.split(new RegExp(`^      ${etiquetas}:`, 'm'))[1] || '';
      for (const re of [/Project(?:, Value)?: void-arcade/, /Environment(?:, Value)?: !Ref Entorno/, /Component(?:, Value)?: \w/, /ManagedBy(?:, Value)?: cloudformation/]) {
        exigir(re.test(t), `${id}: falta la etiqueta ${re.source.split('(')[0]}`);
      }
    }
    if (parte === 'datos' && (tipo.startsWith('S3::') || tipo.startsWith('DynamoDB::'))) {
      exigir(/^    DeletionPolicy: RetainExceptOnCreate\n    UpdateReplacePolicy: Retain$/m.test(texto), `${id}: debe conservarse (RetainExceptOnCreate y Retain)`);
    }
    if (tipo === 'ResourceGroups::Group') {
      // AWS rechaza otros caracteres al crear el grupo, y validate-template no lo ve.
      const d = /^      Description: !Sub '([^']*)'/m.exec(texto)?.[1].replace('${Entorno}', entorno);
      exigir(/^[\sa-zA-Z0-9_.-]+$/.test(d ?? ''), `${id}: la descripción solo admite letras sin tilde, números, espacios y _ . -`);
    }
    const visible = nombre ? nombre.replace('${Entorno}', entorno).replace('${AWS::AccountId}', '<cuenta>') : '(sin nombre propio)';
    const marca = etiquetas === 'stack' ? 'etiquetas del stack' : etiquetas ? 'etiquetado' : 'no admite etiquetas';
    console.log(`  ${tipo.padEnd(34)} ${visible.padEnd(42)} ${marca}${/^    Condition:/m.test(texto) ? ' (opcional)' : ''}`);
  }
}

const leer = (f) => readFileSync(join(dist, f), 'utf8');
const url = (ruta) => new URL(ruta, 'https://voidarcadecy.com');
const rutas = crearRutas();

// _redirects (Cloudflare) y la función Rutas (CloudFront) deben decir lo mismo.
for (const linea of leer('_redirects').split('\n').filter((l) => l.trim() && !l.startsWith('#'))) {
  const [desde, hasta, estado = '302'] = linea.trim().split(/\s+/);
  const r = rutas(url(desde));
  exigir(r.redirige === hasta && String(r.estado) === estado,
    `${desde}: _redirects va a ${hasta} (${estado}) y web.yaml a ${r.redirige || 'ningún lado'} (${r.estado || 200})`);
}
const headers = leer('_headers');
for (const cual of ['sitio', 'staff']) exigir(headers.includes(`: ${CSP[cual]}\n`), `La CSP de ${cual} no es igual en _headers y web.yaml`);

const web = readFileSync(join(import.meta.dirname, 'web.yaml'), 'utf8');
for (const [, seg] of web.matchAll(/AccessControlMaxAgeSec: (\d+)/g)) {
  exigir(headers.includes(`  Strict-Transport-Security: max-age=${seg}\n`), `HSTS: _headers no tiene los ${seg} segundos de web.yaml`);
}

// API Gateway rechaza una etapa que nombra una ruta que todavía no existe.
const etapa = web.split(/^  Etapa:/m)[1].split(/^  \w/m)[0];
const antes = /DependsOn: \[(.+)\]/.exec(etapa)[1].split(', ');
for (const [, clave] of etapa.matchAll(/^        '([A-Z]+ \/[^']+)':/gm)) {
  const ruta = web.split(/^  (?=\w+:$)/m).find((t) => t.includes(`RouteKey: '${clave}'`));
  exigir(ruta && antes.includes(/^\w+/.exec(ruta)[0]), `Etapa: la ruta "${clave}" debe existir y estar en DependsOn`);
}

for (const f of readdirSync(dist, { recursive: true }).filter((x) => x.endsWith('.html'))) {
  const carpeta = `/${relative('.', f).replace(/\/?index\.html$/, '')}`;
  if (f.endsWith('/index.html')) exigir(rutas(url(carpeta)).redirige === `${carpeta}/`, `${carpeta}: agrégala a CARPETAS en web.yaml`);
  const html = leer(f);
  exigir(!/<script(?![^>]*\b(src=|application\/ld\+json))/.test(html), `${f}: tiene un <script> en línea`);
  exigir(!/<style\b|<[^>]+\sstyle=/.test(html), `${f}: tiene estilos en línea`);
  exigir(!/<[^>]+\son[a-z]+=/.test(html), `${f}: tiene un manejador en línea (onclick=...)`);
}

// Con dominio propio: www y cloudfront.net van al dominio, sin perder la consulta.
const conDominio = crearRutas('ejemplo.co');
exigir(conDominio(url('/pase?q=V-0001'), 'www.ejemplo.co').redirige === 'https://ejemplo.co/pase/?q=V-0001', 'www no redirige al dominio');
exigir(conDominio(url('/menu/'), 'x.cloudfront.net').redirige === 'https://ejemplo.co/menu/', 'cloudfront.net no redirige al dominio');
exigir(conDominio(url('/menu/'), 'ejemplo.co').archivo === '/menu/index.html', 'El dominio no sirve la página');

if (fallas.length) {
  console.error(`\n✗ Revisión:\n${fallas.map((f) => `  - ${f}`).join('\n')}`);
  process.exit(1);
}
console.log('\n✓ Nombres, etiquetas, redirecciones y CSP en orden.');
