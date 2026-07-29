import { analyzeCandidate } from '../src/candidate/analyze';
import type { CommentFormMap } from '../src/candidate/contracts';
import {
  clickCommentSubmit,
  fillCommentForm,
  type CommentFormValues,
} from '../src/candidate/page-operations';

type CandidateMessage =
  | { type: 'ANALYZE_CANDIDATE' }
  | { type: 'FILL_COMMENT'; form: CommentFormMap; values: CommentFormValues }
  | { type: 'SUBMIT_COMMENT'; form: CommentFormMap };

export default defineContentScript({
  matches: ['http://*/*', 'https://*/*'],
  registration: 'runtime',
  main() {
    chrome.runtime.onMessage.addListener((message: CandidateMessage) => {
      if (message.type === 'ANALYZE_CANDIDATE') {
        return Promise.resolve(analyzeCandidate(document));
      }
      if (message.type === 'FILL_COMMENT') {
        fillCommentForm(document, message.form, message.values);
        return Promise.resolve({ ok: true });
      }
      if (message.type === 'SUBMIT_COMMENT') {
        clickCommentSubmit(document, message.form);
        return Promise.resolve({ ok: true });
      }
      return undefined;
    });
  },
});
