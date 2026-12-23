import { checkRelativeContentPath, resolveWithin } from './contentPath';

describe('checkRelativeContentPath', () => {
  it.each([
    ['questions/a.png', 'questions/a.png'],
    ['./questions/a.png', 'questions/a.png'],
    ['a/b/c.webp', 'a/b/c.webp'],
  ])('přijme %s', (input, normalized) => {
    expect(checkRelativeContentPath(input)).toEqual({ ok: true, normalized });
  });

  it.each([
    ['../secret.png', 'předchozí adresář'],
    ['questions/../../x.png', 'zanořené ..'],
    ['questions/./a.png', 'tečkový segment'],
    ['%2e%2e/x.png', 'kódované ..'],
    ['questions/%2e%2e/x.png', 'kódované .. uvnitř'],
    ['//evil.example/x.png', 'protokolově relativní URL'],
    ['/abs/x.png', 'absolutní cesta'],
    ['https://evil.example/x.png', 'https'],
    ['data:image/png;base64,AAAA', 'data URL'],
    ['javascript:alert(1)', 'javascript'],
    ['questions\\a.png', 'zpětné lomítko'],
    ['questions/a.png?x=1', 'dotaz'],
    ['questions/a.png#frag', 'fragment'],
    ['questions//a.png', 'prázdný segment'],
    ['questions/a\u0000.png', 'řídicí znak'],
    ['', 'prázdná'],
  ])('odmítne %j (%s)', (input) => {
    expect(checkRelativeContentPath(input).ok).toBe(false);
  });

  it('odmítne ne-řetězce', () => {
    expect(checkRelativeContentPath(42).ok).toBe(false);
    expect(checkRelativeContentPath(null).ok).toBe(false);
  });
});

describe('resolveWithin', () => {
  const dir = new URL('https://example.test/app/tests/t1/');

  it('resolvuje uvnitř adresáře testu', () => {
    expect(resolveWithin(dir, 'questions/a.png')?.href).toBe(
      'https://example.test/app/tests/t1/questions/a.png',
    );
  });

  it('funguje i v podadresáři nasazení', () => {
    const sub = new URL('https://example.test/osp/sub/tests/t1/');
    expect(resolveWithin(sub, './questions/a.png')?.pathname).toBe(
      '/osp/sub/tests/t1/questions/a.png',
    );
  });

  it('vrací null pro únik nebo cizí origin', () => {
    expect(resolveWithin(dir, '../t2/questions/a.png')).toBeNull();
    expect(resolveWithin(dir, '//evil.example/a.png')).toBeNull();
    expect(resolveWithin(dir, 'https://evil.example/a.png')).toBeNull();
  });

  it('vyžaduje adresář zakončený lomítkem', () => {
    expect(resolveWithin(new URL('https://example.test/app/tests/t1'), 'a.png')).toBeNull();
  });
});
