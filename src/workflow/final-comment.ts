import type { FillFormMap } from '../candidate/contracts';
import type { CommentFormValues } from '../candidate/page-operations';
import { containsAnyLinkSyntax } from '../core/link-syntax';
import type { LinkPlacement } from '../core/models';
import type { ProjectProfile } from '../projects/profile';
import { renderSingleBodyLink } from '../publish/link-renderer';

export interface RenderFillValuesInput {
  commentBody: string;
  profile: ProjectProfile;
  form: FillFormMap;
  linkPlacement: LinkPlacement;
  embedBodyLink?: boolean;
}

export function renderFillValues(
  input: RenderFillValuesInput,
): CommentFormValues {
  const body = input.commentBody.trim();
  if (!body || containsAnyLinkSyntax(body)) {
    throw new Error('comment_invalid');
  }
  if (input.linkPlacement === 'website_field') {
    if (!input.form.selectors.website) {
      throw new Error('form_changed');
    }
    return {
      author: input.profile.title,
      email: input.profile.email,
      website: input.profile.url,
      comment: body,
    };
  }
  if (input.form.selectors.website || input.form.adapter !== 'wordpress') {
    throw new Error('body_link_fallback_unsupported');
  }
  if (input.embedBodyLink === false) {
    return {
      author: input.profile.title,
      email: input.profile.email,
      website: '',
      comment: body,
    };
  }
  return {
    author: input.profile.title,
    email: input.profile.email,
    website: '',
    comment: renderSingleBodyLink(body, {
      url: input.profile.url,
      anchorText: input.profile.anchorText,
    }),
  };
}
