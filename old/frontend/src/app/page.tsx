'use client';

import { useState, useEffect, useRef } from 'react';

export default function Home() {
  const [userId, setUserId] = useState('');
  const [inputUserId, setInputUserId] = useState('');
  const [message, setMessage] = useState('');
  const [chat, setChat] = useState<{ message: string; timestamp: string; userId: string }[]>([]);
  const [isConnected, setIsConnected] = useState(false);
  const ws = useRef<WebSocket | null>(null);
  const manualDisconnect = useRef(false);

  const connectWebSocket = () => {
    if (!userId || (ws.current && ws.current.readyState !== WebSocket.CLOSED && ws.current.readyState !== WebSocket.CLOSING)) return;

    manualDisconnect.current = false;
    ws.current = new WebSocket(`ws://localhost:8001/ws/${userId}`);

    ws.current.onopen = () => {
      console.log('WebSocket connected');
      setIsConnected(true);
      const lastTimestamp = localStorage.getItem(`lastTimestamp_${userId}`);
      ws.current?.send(JSON.stringify({ type: 'sync', timestamp: lastTimestamp }));
    };

    ws.current.onmessage = (event) => {
      const receivedMessage = JSON.parse(event.data);
      setChat((prevChat) => [...prevChat, receivedMessage]);
      localStorage.setItem(`lastTimestamp_${userId}`, receivedMessage.timestamp);
    };

    ws.current.onclose = () => {
      console.log('WebSocket disconnected');
      setIsConnected(false);
      if (!manualDisconnect.current) {
        setTimeout(connectWebSocket, 1000);
      }
    };

    ws.current.onerror = (error) => {
      console.error('WebSocket error:', error);
      setIsConnected(false);
      ws.current?.close();
    };
  };

  useEffect(() => {
    if (userId) {
      connectWebSocket();
    }

    return () => {
      manualDisconnect.current = true;
      ws.current?.close();
    };
  }, [userId]);

  const sendMessage = () => {
    if (message && ws.current?.readyState === WebSocket.OPEN) {
      ws.current.send(message);
      setMessage('');
    }
  };

  const handleConnectionToggle = () => {
    if (isConnected) {
      manualDisconnect.current = true;
      ws.current?.close();
    } else {
      connectWebSocket();
    }
  };

  const handleJoin = () => {
    if (inputUserId.trim()) {
      setUserId(inputUserId.trim());
    }
  };

  if (!userId) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center p-24">
        <div className="z-10 w-full max-w-md items-center justify-between font-mono text-sm">
          <h1 className="text-4xl font-bold mb-4">Join Chat</h1>
          <div className="flex">
            <input
              type="text"
              value={inputUserId}
              onChange={(e) => setInputUserId(e.target.value)}
              className="flex-grow border rounded-lg p-2 text-black"
              placeholder="Enter your User ID"
              onKeyPress={(e) => e.key === 'Enter' && handleJoin()}
            />
            <button onClick={handleJoin} className="ml-2 bg-blue-500 text-white rounded-lg px-4 py-2">
              Join
            </button>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="flex min-h-screen flex-col items-center justify-center p-24">
      <div className="z-10 w-full max-w-5xl items-center justify-between font-mono text-sm lg:flex">
        <h1 className="text-4xl font-bold">Real-time Chat (User: {userId})</h1>
      </div>

      <div className="mt-10 flex flex-col w-full max-w-5xl">
        <div className="flex-grow border rounded-lg p-4 h-96 overflow-y-auto">
          {chat.map((msg, index) => (
            <div key={index} className="mb-2">
              <span className="font-bold">{msg.userId}: </span>
              <span>{msg.message}</span>
              <span className="text-xs text-gray-500 ml-2">{new Date(msg.timestamp).toLocaleTimeString()}</span>
            </div>
          ))}
        </div>
        <div className="mt-4 flex">
          <input
            type="text"
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            className="flex-grow border rounded-lg p-2 text-black"
            onKeyPress={(e) => e.key === 'Enter' && sendMessage()}
          />
          <button onClick={sendMessage} className="ml-2 bg-blue-500 text-white rounded-lg px-4 py-2" disabled={!isConnected}>
            Send
          </button>
          <button onClick={handleConnectionToggle} className={`ml-2 text-white rounded-lg px-4 py-2 ${isConnected ? 'bg-red-500' : 'bg-green-500'}`}>
            {isConnected ? 'Disconnect' : 'Connect'}
          </button>
        </div>
      </div>
    </main>
  );
}
