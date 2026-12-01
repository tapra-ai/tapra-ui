'use client';

import { Copy, RotateCcw, Volume2 } from 'lucide-react';

import {
  Message,
  MessageAction,
  MessageActions,
  MessageAvatar,
  MessageContent,
  MessageTimestamp
} from '@/components/ui/message';

export const demoMeta = [
  { id: 'thread', title: 'A mixed-language thread, grouped', component: 'MessageThread' },
  { id: 'status', title: 'Delivery states', component: 'MessageStatusStates' },
  { id: 'variants', title: 'Contained vs flat', component: 'MessageVariants' }
];

/**
 * The realistic case this library exists for: one thread, three scripts,
 * consecutive sends. Everything below is automatic — zero props were passed
 * beyond `from`:
 *
 * - Grouping: the two user messages zip together (tighter gap, corner
 *   cascade); so do the assistant's. Watch the sender-side corners: only the
 *   LAST bubble of each run carries the tight 2px tail.
 * - The avatar shows once per run, bottom-aligned beside the last bubble.
 * - Every bubble resolves its own direction: the Derja/Latin mixed line keeps
 *   its punctuation glued to its own word instead of jumping to the edge.
 * - Hover a message (desktop) to reveal its actions — touch devices always
 *   see them.
 */
export function MessageThread() {
  return (
    <div className='flex w-full max-w-xl flex-col gap-4'>
      <Message from='user'>
        {/* Every message in a run renders its avatar: the cascade hides all
            but the last, but the invisible footprint is what keeps every
            bubble in the group aligned to the same edge. Omitting it mid-run
            breaks that edge — no prop can repair it from outside. */}
        <MessageAvatar name='Yassine Ben Ali' />
        <MessageContent>نحب نحجز تابليت لاربعة people for tonight</MessageContent>
        <MessageActions>
          <MessageAction label='Copy message'>
            <Copy />
          </MessageAction>
        </MessageActions>
      </Message>

      {/* Second consecutive user message: no grouping prop exists — two
          adjacent same-sender messages ARE a group. The first avatar is
          now invisible but still occupies its gutter; this one shows. */}
      <Message from='user'>
        <MessageAvatar name='Yassine Ben Ali' />
        <MessageContent>برشا ضيوف! — et dis-leur on arrive في 8.</MessageContent>
        <MessageActions>
          <MessageAction label='Copy message'>
            <Copy />
          </MessageAction>
          <MessageTimestamp className='ms-2 basis-auto' status='read'>
            20:41
          </MessageTimestamp>
        </MessageActions>
      </Message>

      <Message from='assistant'>
        <MessageAvatar name='Tapra Assistant' />
        <MessageContent>
          Bien sûr ! J'ai trouvé une table pour 4 personnes ce soir à 20h.
        </MessageContent>
      </Message>

      <Message from='assistant'>
        <MessageAvatar name='Tapra Assistant' />
        <MessageContent>
          Voulez-vous que je confirme la réservation ? التابليت محجوزة — نلقاوكم الليلة.
        </MessageContent>
        <MessageActions>
          <MessageAction label='Copy message'>
            <Copy />
          </MessageAction>
          <MessageAction label='Read aloud'>
            <Volume2 />
          </MessageAction>
          <MessageAction label='Retry'>
            <RotateCcw />
          </MessageAction>
          <MessageTimestamp className='ms-2 basis-auto'>20:41</MessageTimestamp>
        </MessageActions>
      </Message>

      <Message from='user'>
        <MessageAvatar name='Yassine Ben Ali' />
        <MessageContent>Yes please, confirm it.</MessageContent>
      </Message>
    </div>
  );
}

/**
 * The five delivery states as they actually occur: a user whose messages
 * stop going through. Note what the grouping does here — same sender back
 * to back, so the bubbles zip, the tails cascade, and each state row keeps
 * the timestamp aligned to the user's edge.
 */
export function MessageStatusStates() {
  return (
    <div className='flex w-full max-w-xl flex-col gap-4'>
      <Message from='user'>
        <MessageContent>Did the confirmation go through?</MessageContent>
        <MessageTimestamp status='read'>20:42</MessageTimestamp>
      </Message>
      <Message from='user'>
        <MessageContent>The restaurant hasn't replied yet.</MessageContent>
        <MessageTimestamp status='delivered'>20:45</MessageTimestamp>
      </Message>
      <Message from='user'>
        <MessageContent>نحب نلغي الحجز — cancel it please.</MessageContent>
        <MessageTimestamp status='sent'>20:47</MessageTimestamp>
      </Message>
      <Message from='user'>
        <MessageContent>Hello? Is this going through?</MessageContent>
        <MessageTimestamp status='sending'>20:48</MessageTimestamp>
      </Message>
      <Message from='user'>
        <MessageContent>Hello??</MessageContent>
        <MessageTimestamp status='error'>20:49</MessageTimestamp>
      </Message>
    </div>
  );
}

/** Contained bubbles vs flat prose — same alignment logic, no surface. */
export function MessageVariants() {
  return (
    <div className='flex w-full max-w-xl flex-col gap-6'>
      <div className='flex flex-col gap-3'>
        <p className='text-muted-foreground text-xs'>contained — the default bubble surface</p>
        <Message from='assistant'>
          <MessageContent variant='contained'>
            Reservation confirmed for tonight at 20:00. Confirmation #4821.
          </MessageContent>
        </Message>
      </div>
      <div className='flex flex-col gap-3'>
        <p className='text-muted-foreground text-xs'>flat — long-form answers, no bubble</p>
        <Message from='assistant'>
          <MessageContent variant='flat'>
            Voici les détails de votre réservation : une table pour quatre personnes, ce soir à
            20h00, au restaurant El Ali. الحجز مؤكد — تلقاوكم الليلة.
          </MessageContent>
        </Message>
      </div>
    </div>
  );
}
