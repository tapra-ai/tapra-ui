'use client';

import type { CSSProperties, ReactNode } from 'react';
import { Copy, RotateCcw, Volume2 } from 'lucide-react';

import {
  Message,
  MessageAction,
  MessageActions,
  MessageAvatar,
  MessageContent,
  MessageTimestamp,
  MessageTyping
} from '@/components/ui/message';

export const demoMeta = [
  { id: 'thread', title: 'A mixed-language thread, grouped', component: 'MessageThread' },
  { id: 'cascade', title: 'The grouping cascade, in a rounded scope', component: 'MessageCascade' },
  { id: 'rtl', title: 'An RTL thread, natively', component: 'MessageRtlThread' },
  { id: 'longform', title: 'Long-form: measure and the flat variant', component: 'MessageLongform' },
  { id: 'states', title: 'States: delivery, edited, typing', component: 'MessageStates' }
];

/* Instrument-grade micro label: the docs' caption voice — mono, uppercase,
   tracked — for the notes a demo needs. dir auto because a consumer's Arabic
   copy must still shape correctly in the same slot. */
function MicroLabel({ children }: { children: ReactNode }) {
  return (
    <span
      dir='auto'
      className='text-muted-foreground font-mono text-[10px] font-medium tracking-[0.14em] uppercase select-none'
    >
      {children}
    </span>
  );
}

/* The rounded-proof scope. The docs app is a flat theme (data-radius='0' on
   <html>), which flattens every token-derived corner — correct for Tapra,
   but the corner cascade IS the message anatomy, and a demo that cannot
   show it teaches nothing. This wrapper re-declares the radius tokens and
   opts out of the flattening tables (nearest-carrier data-radius), exactly
   the way the theme studio's preview scope does. Consumers on a stock
   shadcn theme get this look with zero wrappers — it is the component's
   natural state. */
function RoundedScope({ children }: { children: ReactNode }) {
  return (
    <div
      data-radius='0.5rem'
      style={
        {
          '--radius': '0.5rem',
          '--radius-xs': '2px',
          '--radius-xl': '12px',
          '--radius-2xl': '16px',
          '--radius-3xl': '20px',
          '--radius-4xl': '24px'
        } as CSSProperties
      }
      className='contents'
    >
      {children}
    </div>
  );
}

/**
 * The canonical thing, first: one thread, three scripts, consecutive sends.
 * Everything below is automatic — zero props were passed beyond `from`:
 *
 * - Grouping: the two user messages zip together (tighter gap, corner
 *   cascade); so do the assistant's. Watch the sender-side corners: only the
 *   LAST bubble of each run carries the tight 2px tail.
 * - The avatar shows once per run, bottom-aligned beside the last bubble.
 * - Every bubble resolves its own direction per paragraph: the Derja/Latin
 *   mixed lines keep their punctuation glued to the word that owns it.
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
        <MessageContent>نحب نحجز تابليت لأربعة people for tonight</MessageContent>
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
        {/* No trailing period on the Latin tail: a sentence-ending period
            after Latin text in an RTL paragraph is neutral-directional and
            drifts to the visual left of the run — correct Unicode behavior
            that still reads as a typo. Real texting copy avoids the trap,
            so the demo does too. */}
        <MessageContent>برشا ضيوف! قلهم نوصلو في 8 — we're on time</MessageContent>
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
        <MessageContent>Bien sûr ! J'ai trouvé une table pour 4 personnes ce soir à 20h.</MessageContent>
      </Message>

      <Message from='assistant'>
        <MessageAvatar name='Tapra Assistant' />
        {/* Two real bidi paragraphs, one bubble: the French line left-aligns,
            the Derja line right-aligns — plaintext re-resolution working on
            the whitespace-pre-line boundary the explicit newline creates.
            JSX whitespace never produces that boundary on its own: the
            newline must be spelled {'\n'}. */}
        <MessageContent>
          Voulez-vous que je confirme la réservation ?{'\n'}
          التابلة محجوزة — نلقاوكم الليلة.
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
 * The corner morphology, isolated. The docs theme is rectangular — the
 * cascade is invisible in it — so this demo re-rounds its own scope (see
 * RoundedScope above: exactly what a stock shadcn install renders by
 * default). Read the sender-side edge of each lane top to bottom: large,
 * then nested, then the tight tail on the final bubble — a continuous
 * thread, not a stack of identical balloons. The same zip governs both
 * lanes, mirrored.
 */
export function MessageCascade() {
  return (
    <RoundedScope>
      <div className='flex w-full max-w-xl flex-col gap-4'>
        <div className='flex flex-col gap-2'>
          {/* Logical copy, not physical: in an RTL frame the assistant tail
              sits bottom-RIGHT. The corner utilities are logical (es/ee) —
              they resolve against the thread direction — so the demo's own
              words must speak logically too, or the label contradicts the
              composition the moment direction flips. */}
          <MicroLabel>assistant run — the tail belongs to the last bubble only</MicroLabel>
          <div className='flex flex-col gap-4'>
            <Message from='assistant'>
              <MessageAvatar name='Tapra Assistant' />
              <MessageContent>Checking the reservation system now.</MessageContent>
            </Message>
            <Message from='assistant'>
              <MessageAvatar name='Tapra Assistant' />
              <MessageContent>Found two options for tonight.</MessageContent>
            </Message>
            <Message from='assistant'>
              <MessageAvatar name='Tapra Assistant' />
              <MessageContent>The 20h slot is still open — want it?</MessageContent>
            </Message>
          </div>
        </div>
        <div className='flex flex-col gap-2'>
          <MicroLabel>user run — same zip, mirrored across the lane divide</MicroLabel>
          <div className='flex flex-col gap-4'>
            <Message from='user'>
              <MessageAvatar name='Yassine Ben Ali' />
              <MessageContent>Yes.</MessageContent>
            </Message>
            <Message from='user'>
              <MessageAvatar name='Yassine Ben Ali' />
              <MessageContent>Take the 20h one.</MessageContent>
            </Message>
            <Message from='user'>
              <MessageAvatar name='Yassine Ben Ali' />
              <MessageContent>And add a note: quiet corner if possible.</MessageContent>
            </Message>
          </div>
        </div>
      </div>
    </RoundedScope>
  );
}

/**
 * RTL is not a mirror of the English demo — it is the composition the
 * library is built for, in its own thread direction. Everything below
 * inherits direction: the lanes flip (user bubbles on the left), the tails
 * mirror, the avatar rides the other edge, and the one French line inside
 * the Derja thread still resolves its own paragraph direction — Latin
 * left-aligned inside a right-to-left thread, tail unmoved.
 *
 * Pin the preview frame's direction control to rtl to see the same thread
 * in the tester; this demo carries its own dir='rtl' so it is natively
 * Arabic regardless of the frame.
 */
export function MessageRtlThread() {
  return (
    <div dir='rtl' className='flex w-full max-w-xl flex-col gap-4'>
      <Message from='user'>
        <MessageAvatar name='ياسين بن علي' />
        <MessageContent>نجم نبدل موعد الحجز متاع الليلة؟</MessageContent>
        <MessageTimestamp status='read'>20:41</MessageTimestamp>
      </Message>
      <Message from='assistant'>
        <MessageAvatar name='مساعد تابرا' />
        <MessageContent>أكيد. الحجز الحالي في الثامنة — تحب نتقدمو ولا نتاخرو؟</MessageContent>
      </Message>
      <Message from='assistant'>
        <MessageAvatar name='مساعد تابرا' />
        <MessageContent>Et si vous préférez, je peux aussi chercher un autre restaurant.</MessageContent>
      </Message>
      <Message from='user'>
        <MessageAvatar name='ياسين بن علي' />
        <MessageContent>خلي نفس المطعم، بدلها لتسعة ونص.</MessageContent>
        <MessageTimestamp status='delivered'>20:42</MessageTimestamp>
      </Message>
    </div>
  );
}

/**
 * Long-form answers. Two surfaces, one measure:
 *
 * - contained caps at 65ch — the ceiling for bubble text. The long answer
 *   below is exactly the kind of paragraph that exposes a bad measure:
 *   watch the right edge hold the rag inside a readable width.
 * - flat drops the surface for document-length output (68ch, prose measure)
 *   but keeps the thread's alignment, direction resolution and leading.
 */
export function MessageLongform() {
  return (
    <div className='flex w-full max-w-xl flex-col gap-6'>
      <div className='flex flex-col gap-2'>
        <MicroLabel>contained — long text, capped at 65ch</MicroLabel>
        <div className='flex flex-col gap-4'>
          <Message from='assistant'>
            <MessageContent>
              La réservation est confirmée pour ce soir à 20h, table de quatre, terrasse côté jardin.
              Le restaurant demande une arrivée dans les quinze minutes suivant l'horaire — après
              cela la table est relâchée, surtout le week-end. الحجز مؤكد — وصل في الوقت وكل حاجة
              تمشي مليح.
            </MessageContent>
          </Message>
        </div>
      </div>
      <div className='flex flex-col gap-2'>
        <MicroLabel>flat — document-length answers, no surface</MicroLabel>
        <div className='flex flex-col gap-4'>
          <Message from='assistant'>
            <MessageContent variant='flat'>
              Voici le récapitulatif complet. Une table pour quatre personnes au restaurant El Ali,
              ce soir à 20h00, terrasse côté jardin, confirmation n° 4821. L'annulation est gratuite
              jusqu'à deux heures avant le service ; passé ce délai le restaurant applique ses
              conditions habituelles. Le menu du soir est disponible sur place en français et en
              arabe, et la terrasse est couverte en cas de pluie — rien à prévoir de votre côté.
              {'\n\n'}
              التفاصيل كل محفوظة عندهم باسمك. كي توصل، قول الرقم 4821 ولا اسم الحجز وبرك — والطلبية
              تتأكد في الحين.
            </MessageContent>
          </Message>
        </div>
      </div>
    </div>
  );
}

/**
 * The honest states of a message log, as they actually occur: a user whose
 * messages stop going through, an edited correction, and the agent typing.
 *
 * Delivery rows show what the log means — the error state speaks its
 * sentence ("Failed to send") instead of hinting it with a red glyph, the
 * edited marker sits before the time where it belongs, and the typing
 * indicator is a real bubble-shaped promise: same lane surface, same tail,
 * three dots riding a 1.2s reading-direction wave. Under reduced motion
 * the dots park mid-tone, static — the glyph itself carries the meaning.
 */
export function MessageStates() {
  return (
    <div className='flex w-full max-w-xl flex-col gap-4'>
      <Message from='user'>
        <MessageContent>Did the confirmation go through?</MessageContent>
        <MessageTimestamp status='read'>20:42</MessageTimestamp>
      </Message>
      <Message from='user'>
        <MessageContent>The restaurant hasn't replied yet.</MessageContent>
        <MessageTimestamp status='delivered' edited>
          20:45
        </MessageTimestamp>
      </Message>
      <Message from='user'>
        {/* Same trailing-period trap as the thread demo — neutral
            punctuation after a Latin tail drifts visual-left in an RTL
            paragraph. Real copy almost never carries it; the demo doesn't
            either. */}
        <MessageContent>نحب نلغي الحجز — cancel it please</MessageContent>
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
      <Message from='assistant'>
        <MessageAvatar name='Tapra Assistant' />
        <MessageTyping />
      </Message>
    </div>
  );
}
