export interface CreateSamlResponseOptions {
  audiences?: string[];
  confirmationMethod?: string;
  confirmationNotOnOrAfter?: string | null;
  destination?: string | null;
  notBefore?: string;
  notOnOrAfter?: string;
  recipient?: string | null;
  responseInResponseTo?: string | null;
  statusCode?: string;
  subject?: { nameId?: string; loginId?: string };
  signedElement?: 'Assertion' | 'Response';
  attributes?: { name: string; values: string[] }[];
}
