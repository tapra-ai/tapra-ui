'use client';

import { Copy, RotateCcw, Volume2 } from 'lucide-react';

import {
  Message,
  MessageAction,
  MessageActions,
  MessageAvatar,
  MessageContent
} from '@/components/ui/message';

export const demoMeta = [
  { id: 'basic', title: 'A mixed-language thread', component: 'MessageBasic' },
  { id: 'variants', title: 'Contained vs flat', component: 'MessageVariants' }
];

/**
 * The realistic case this library exists for: one thread, three scripts.
 * Every bubble resolves its own direction through dir='auto' — watch the
 * punctuation of the Derja/Latin mixed line stay glued to its own word
 * instead of jumping to the wrong edge.
 */
export function MessageBasic() {
  return (
    <div className='flex w-full max-w-xl flex-col gap-4'>
      <Message from='user'>
        <MessageContent>نحب نحجز تابليت لاربعة people for tonight — برشا ضيوف!</MessageContent>
        <MessageActions>
          <MessageAction label='Copy message'>
            <Copy />
          </MessageAction>
        </MessageActions>
      </Message>

      <Message from='assistant'>
        <MessageAvatar name='Tapra Assistant' />
        <MessageContent>
          Bien sûr ! J'ai trouvé une table pour 4 personnes ce soir à 20h. Voulez-vous que je
          confirme la réservation ?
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
        </MessageActions>
      </Message>

      <Message from='user'>
        <MessageContent>Yes please, et dis-leur on arrive في 8.</MessageContent>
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
          <MessageContent variant='flat' className='max-w-full'>
            Voici les détails de votre réservation : une table pour quatre personnes, ce soir à
            20h00, au restaurant El Ali. الحجز مؤكد — تلقاوكم الليلة.
          </MessageContent>
        </Message>
      </div>
    </div>
  );
}
