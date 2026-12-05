import { isSwaggerEnabled } from './swagger';

describe('isSwaggerEnabled', () => {
  it.each([
    [{}, false], // Standard: aus
    [{ SWAGGER_ENABLED: 'false' }, false],
    [{ SWAGGER_ENABLED: '1' }, false], // nur genau "true"
    [{ SWAGGER_ENABLED: 'TRUE' }, false],
    [{ SWAGGER_ENABLED: 'true' }, true],
    [{ SWAGGER_ENABLED: 'true', NODE_ENV: 'development' }, true],
    [{ SWAGGER_ENABLED: 'true', NODE_ENV: 'production' }, false], // Produktion: immer aus
  ])('%j → %s', (env, expected) => {
    expect(isSwaggerEnabled(env)).toBe(expected);
  });
});
