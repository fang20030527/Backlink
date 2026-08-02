import { render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { AuditItem, UiApi } from '../../src/ui/api';
import { AuditPage } from '../../src/ui/pages/AuditPage';

const audit: AuditItem = {
  id: 'audit-1',
  schemaVersion: 2,
  projectId: 'project-1',
  requestedUrl: 'https://blog.example/post',
  finalUrl: 'https://blog.example/post?view=full',
  origin: 'https://blog.example',
  domain: 'blog.example',
  language: 'fr',
  adapter: 'wordpress',
  articleTitle: 'Planifier deux tours à l’avance',
  excerpt: 'Le texte explique pourquoi conserver des options aide la prochaine décision.',
  commentBody: 'La distinction entre valeur immédiate et options futures rend le conseil très concret.',
  qualityCodes: ['page_language', 'link_free', 'page_specific'],
  linkPlacement: 'website_field',
  filledAt: '',
  requiresRegeneration: false,
  recoveryMessage: '',
  profile: {
    id: 'project-1',
    title: 'Arcade Atlas',
    url: 'https://games.example/',
    description: 'Browser strategy games',
    anchorText: 'arcade strategy guide',
    email: 'editor@example.com',
    profileRevision: 1,
    needsAnchor: false,
    valid: true,
    error: '',
  },
};

function apiFor(item: AuditItem): UiApi {
  return {
    getAuditPage: vi.fn().mockResolvedValue({
      rows: [item], total: 1, page: 0, pageSize: 1,
    }),
    fillAudit: vi.fn().mockResolvedValue(undefined),
    verifyAudit: vi.fn().mockResolvedValue(undefined),
    regenerateAudit: vi.fn().mockResolvedValue(undefined),
    skipAudit: vi.fn().mockResolvedValue(undefined),
    openTask: vi.fn().mockResolvedValue(undefined),
  } as unknown as UiApi;
}

describe('AuditPage V2', () => {
  it('shows bounded target context, five project fields and link-free draft', async () => {
    render(<AuditPage api={apiFor(audit)} onChanged={vi.fn()} />);

    expect(await screen.findByText(audit.finalUrl)).toBeInTheDocument();
    expect(screen.getByText(audit.articleTitle)).toBeInTheDocument();
    expect(await screen.findByDisplayValue(audit.commentBody)).toBeInTheDocument();
    expect(screen.getByText(/网站字段/)).toBeInTheDocument();
    expect(screen.getByText(audit.profile!.title)).toBeInTheDocument();
    expect(screen.getByText(audit.profile!.url)).toBeInTheDocument();
    expect(screen.getByText(audit.profile!.description)).toBeInTheDocument();
    expect(screen.getByText(audit.profile!.anchorText)).toBeInTheDocument();
    expect(screen.getByText(audit.profile!.email)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '一键填入' })).toBeEnabled();
  });

  it('prevents direct filling of a legacy audit', async () => {
    const legacy = {
      ...audit,
      schemaVersion: 1 as const,
      requiresRegeneration: true,
      recoveryMessage: '旧审核记录，需要重新生成后才能安全填入',
    };
    render(<AuditPage api={apiFor(legacy)} onChanged={vi.fn()} />);

    await waitFor(() => expect(screen.getByRole('button', { name: '一键填入' }))
      .toBeDisabled());
    expect(screen.getByText('旧审核记录，需要重新生成后才能安全填入'))
      .toBeInTheDocument();
  });
});
