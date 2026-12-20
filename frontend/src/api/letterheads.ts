import { apiClient } from './client';

export interface LetterheadElement {
  id: string;
  kind?: 'text' | 'image';
  text?: string;
  src?: string;
  height?: number;
  x: number;
  y: number;
  width: number;
  fontSize?: number;
  color?: string;
  bold?: boolean;
  align?: 'left' | 'center' | 'right';
  page?: number;
}

export interface LetterheadTemplate {
  id: string;
  companyId: string;
  name: string;
  backgroundType: 'blank' | 'pdf' | 'image';
  backgroundData: string | null;
  backgroundName: string | null;
  pageWidth: number;
  pageHeight: number;
  backgroundPage: number;
  elements: LetterheadElement[];
}

export type LetterheadInput = Omit<LetterheadTemplate, 'id' | 'companyId'>;

export async function listLetterheads(companyId: string) {
  const { data } = await apiClient.get<LetterheadTemplate[]>(`/companies/${companyId}/letterheads`);
  return data;
}

export async function createLetterhead(companyId: string, input: LetterheadInput) {
  const { data } = await apiClient.post<LetterheadTemplate>(`/companies/${companyId}/letterheads`, input);
  return data;
}

export async function updateLetterhead(companyId: string, id: string, input: LetterheadInput) {
  const { data } = await apiClient.put<LetterheadTemplate>(`/companies/${companyId}/letterheads/${id}`, input);
  return data;
}

export async function deleteLetterhead(companyId: string, id: string) {
  await apiClient.delete(`/companies/${companyId}/letterheads/${id}`);
}
