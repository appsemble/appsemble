export interface CreateSamlResponseOptions {
  statusCode?: string;
  subject?: { nameId?: string; loginId?: string };
  signedElement?: 'Assertion' | 'Response';
  attributes?: { name: string; values: string[] }[];
}
