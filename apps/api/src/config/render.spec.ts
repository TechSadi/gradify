import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ENV_NAMES } from './env';

const blueprint = readFileSync(resolve(__dirname, '../../render.yaml'), 'utf8');

// Render sets the first two itself. SMTP is for development: production sends with Resend.
const NOT_LISTED = ['PORT', 'RENDER_GIT_COMMIT', 'SMTP_HOST', 'SMTP_PORT'];

describe('render.yaml', () => {
  const entries = [...blueprint.matchAll(/^ +- key: (\w+)\n +(.+)$/gm)];

  it('lists every variable the API reads in production', () => {
    const listed = entries.map(([, name]) => name);
    expect(listed.sort()).toEqual(ENV_NAMES.filter((name) => !NOT_LISTED.includes(name)).sort());
  });

  it('holds no values, so no secret can be committed', () => {
    expect(entries.filter(([, , setting]) => setting !== 'sync: false')).toEqual([]);
    expect(blueprint).not.toMatch(/^\s*(- )?(value|generateValue|fromGroup):/m);
  });

  it('is one free Docker service with a health check that leaves the database asleep', () => {
    expect(blueprint.match(/^ +- type: /gm)).toHaveLength(1);
    expect(blueprint).toMatch(/^ +runtime: docker$/m);
    expect(blueprint).toMatch(/^ +plan: free$/m);
    expect(blueprint).toMatch(/^ +healthCheckPath: \/api\/health$/m);
  });
});
