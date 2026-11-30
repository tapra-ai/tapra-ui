'use client';

import { useEffect, useRef, useState } from 'react';
import { MessageSquare } from 'lucide-react';

import {
  Conversation,
  ConversationContent,
  ConversationEmptyState,
  ConversationScrollButton
} from '@/components/ui/conversation';
import { Message, MessageContent } from '@/components/ui/message';

export const demoMeta = [
  { id: 'streaming', title: 'Streaming follow behavior', component: 'ConversationStreaming' },
  { id: 'empty', title: 'Empty state', component: 'ConversationEmpty' }
];

interface DemoMessage {
  from: 'user' | 'assistant';
  text: string;
}

const SCRIPT: DemoMessage[] = [
  { from: 'user', text: 'نحب نعرف على الـ pricing متاع الـ API' },
  {
    from: 'assistant',
    text: 'Bien sûr ! La tarification est à la minute de transcription. Voice models are billed per character, et le solde est prépayé.'
  },
  { from: 'user', text: 'And the free tier? فيه مجانية؟' },
  {
    from: 'assistant',
    text: 'نعم — عندك minutes مجانية كل شهر. Once they are consumed, billing starts automatically. You can watch usage in the dashboard.'
  },
  { from: 'user', text: 'Parfait. Et comment je recharge le solde ?' },
  {
    from: 'assistant',
    text: 'From the dashboard: Billing → Recharge. الدفع يولي available فورًا — instant top-up, no delay.'
  }
];

/**
 * Simulated streaming: messages append on a timer while the container
 * follows. Scroll UP to read history — follow breaks and the jump button
 * appears; jump back down and follow resumes. The key detail: follow never
 * fights the user.
 */
export function ConversationStreaming() {
  const [messages, setMessages] = useState<DemoMessage[]>([SCRIPT[0]!]);
  const [running, setRunning] = useState(true);
  const indexRef = useRef(1);

  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => {
      indexRef.current += 1;
      if (indexRef.current > SCRIPT.length) {
        setRunning(false);
        window.clearInterval(timer);
        return;
      }
      setMessages(SCRIPT.slice(0, indexRef.current));
    }, 1400);
    return () => window.clearInterval(timer);
  }, [running]);

  return (
    <div className='w-full max-w-xl space-y-2'>
      <Conversation className='border-border bg-card h-72 rounded-xl border'>
        {messages.length === 0 ? (
          <ConversationEmptyState
            icon={<MessageSquare />}
            title='No messages yet'
            description='Say something — voice or text.'
          />
        ) : (
          <ConversationContent>
            {messages.map((message, index) => (
              <Message key={index} from={message.from}>
                <MessageContent>{message.text}</MessageContent>
              </Message>
            ))}
          </ConversationContent>
        )}
        <ConversationScrollButton />
      </Conversation>
      <div className='flex items-center gap-3'>
        <button
          type='button'
          onClick={() => {
            indexRef.current = 1;
            setMessages([SCRIPT[0]!]);
            setRunning(true);
          }}
          className='bg-primary text-primary-foreground inline-flex h-8 items-center rounded-md px-3 text-xs font-semibold'
        >
          Replay stream
        </button>
        <span className='text-muted-foreground text-xs'>
          Scroll up while streaming — follow breaks; jump back down to resume.
        </span>
      </div>
    </div>
  );
}

/** The zero-message surface. */
export function ConversationEmpty() {
  return (
    <Conversation className='border-border bg-card h-64 w-full max-w-xl rounded-xl border'>
      <ConversationEmptyState
        icon={<MessageSquare />}
        title='ابدا المحادثة'
        description='Tunisian, French or English — نفهم الكل.'
      />
    </Conversation>
  );
}
