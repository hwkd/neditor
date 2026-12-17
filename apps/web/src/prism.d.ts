/** The little of Prism the demo uses: the package ships no types. */
declare module 'prismjs' {
  namespace Prism {
    interface Token {
      readonly type: string;
      readonly content: TokenStream;
    }

    type TokenStream = string | Token | (string | Token)[];
  }

  const Prism: {
    readonly languages: Readonly<Record<string, object | undefined>>;
    tokenize(code: string, grammar: object): (string | Prism.Token)[];
  };

  export default Prism;
}

declare module 'prismjs/components/*';
