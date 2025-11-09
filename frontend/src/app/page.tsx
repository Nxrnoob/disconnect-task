'use client';

import { useState, useEffect, useRef } from 'react';

export default function Home() {
  const [userId, setUserId] = useState('');
  const [inputUserId, setInputUserId] = useState('');
  const [message, setMessage] = useState('');
  const [chat, setChat] = useState<{ message: string; timestamp: string; userId: string }[]>([]);
  const [isConnected, setIsConnected] = useState(false);
  const [channels, setChannels] = useState<string[]>(['general']);
  const [currentChannel, setCurrentChannel] = useState('general');
  const [newChannelName, setNewChannelName] = useState('');
  const ws = useRef<WebSocket | null>(null);
  const reconnectTimeout = useRef<NodeJS.Timeout | null>(null);
  const isSwitchingChannel = useRef(false);
  const isManuallyDisconnected = useRef(false);

  // Load state from localStorage and fetch initial messages on component mount
  useEffect(() => {
    const savedUserId = localStorage.getItem('chat_userId');
    const savedCurrentChannel = localStorage.getItem('chat_currentChannel');
    
    if (savedUserId) {
      setUserId(savedUserId);
      setInputUserId(savedUserId);
    }
    
    const channelToUse = savedCurrentChannel || currentChannel;
    if (channelToUse) {
      setCurrentChannel(channelToUse);
      // Fetch initial channel messages
      const fetchInitialMessages = async () => {
        try {
          const response = await fetch(`http://localhost:8001/channels/${encodeURIComponent(channelToUse)}/messages`);
          const data = await response.json();
          setChat(data.messages);
        } catch (error) {
          console.error('Failed to fetch initial channel messages:', error);
          setChat([]);
        }
      };
      
      fetchInitialMessages();
    }
  }, []);

  // Save state to localStorage
  useEffect(() => {
    if (userId) {
      localStorage.setItem('chat_userId', userId);
    }
  }, [userId]);

  useEffect(() => {
    if (currentChannel) {
      localStorage.setItem('chat_currentChannel', currentChannel);
    }
  }, [currentChannel]);

  // Fetch available channels
  const fetchChannels = async () => {
    try {
      const response = await fetch('http://localhost:8001/channels');
      const data = await response.json();
      setChannels(data.channels);
    } catch (error) {
      console.error('Failed to fetch channels:', error);
    }
  };

  // Create new channel
  const createChannel = async () => {
    const channelName = newChannelName.trim();
    if (channelName) {
      try {
        const response = await fetch(`http://localhost:8001/channels/${encodeURIComponent(channelName)}`, {
          method: 'POST'
        });
        const data = await response.json();
        if (data.status === 'success') {
          // Refresh channel list after successful creation
          await fetchChannels();
          setNewChannelName('');
        } else {
          console.error('Failed to create channel:', data.message);
        }
      } catch (error) {
        console.error('Failed to create channel:', error);
      }
    }
  };

  // Connect to WebSocket
  const connectWebSocket = () => {
    // Clear any existing reconnect timeout
    if (reconnectTimeout.current) {
      clearTimeout(reconnectTimeout.current);
      reconnectTimeout.current = null;
    }

    // Don't connect if no userId
    if (!userId) return;

    // Close existing WebSocket connection if open
    if (ws.current) {
      ws.current.close();
    }

    // Reset manual disconnect flag when user intentionally reconnects
    isManuallyDisconnected.current = false;

    // Use channel-aware endpoint
    const newWs = new WebSocket(`ws://localhost:8001/ws/${currentChannel}/${userId}`);
    ws.current = newWs;

    newWs.onopen = () => {
      console.log(`WebSocket connected to channel: ${currentChannel}`);
      setIsConnected(true);
      // Send sync request to get missed messages
      const lastTimestamp = localStorage.getItem(`lastTimestamp_${userId}_${currentChannel}`);
      if (lastTimestamp) {
        newWs.send(JSON.stringify({ type: 'sync', timestamp: lastTimestamp }));
      } else {
        // If no timestamp, send sync request without timestamp to get all history
        newWs.send(JSON.stringify({ type: 'sync' }));
      }
    };

    newWs.onmessage = (event) => {
      try {
        const receivedMessage = JSON.parse(event.data);
        console.log('Received message:', receivedMessage);
        if (receivedMessage.type === 'channel_update') {
          // Update channel list
          setChannels(receivedMessage.channels);
        } else {
          // Regular chat message
          setChat((prevChat) => {
            // Avoid duplicate messages by checking timestamp and content
            const isDuplicate = prevChat.some(msg => 
              msg.timestamp === receivedMessage.timestamp && 
              msg.userId === receivedMessage.userId && 
              msg.message === receivedMessage.message
            );
            
            if (!isDuplicate) {
              console.log('Adding new message to chat:', receivedMessage);
              return [...prevChat, receivedMessage];
            } else {
              console.log('Duplicate message detected, skipping:', receivedMessage);
            }
            return prevChat;
          });
          
          if (receivedMessage.timestamp) {
            localStorage.setItem(`lastTimestamp_${userId}_${currentChannel}`, receivedMessage.timestamp);
          }
        }
      } catch (error) {
        console.error('Error parsing WebSocket message:', error);
      }
    };

    newWs.onclose = () => {
      console.log('WebSocket disconnected');
      setIsConnected(false);
      // Only reconnect if not switching channels and not manually disconnected
      if (!isSwitchingChannel.current && !isManuallyDisconnected.current) {
        console.log('Attempting to reconnect in 1 second...');
        reconnectTimeout.current = setTimeout(connectWebSocket, 1000);
      }
    };

    newWs.onerror = (error) => {
      console.error('WebSocket error:', error);
      setIsConnected(false);
    };
  };

  // Handle channel switching
  const switchChannel = async (channel: string) => {
    isSwitchingChannel.current = true;
    
    // Close current connection
    if (ws.current) {
      ws.current.close();
    }
    
    // Set new channel and clear chat temporarily
    setCurrentChannel(channel);
    setChat([]);
    
    // Fetch channel messages
    try {
      const response = await fetch(`http://localhost:8001/channels/${encodeURIComponent(channel)}/messages`);
      const data = await response.json();
      setChat(data.messages);
    } catch (error) {
      console.error('Failed to fetch channel messages:', error);
      setChat([]);
    }
    
    // Reset the switching flag after a short delay to allow reconnection
    setTimeout(() => {
      isSwitchingChannel.current = false;
    }, 100);
  };

  // Initialize channels and polling
  useEffect(() => {
    fetchChannels();
    const interval = setInterval(fetchChannels, 5000);
    return () => clearInterval(interval);
  }, []);

  // Handle WebSocket connection when userId or channel changes
  useEffect(() => {
    if (userId) {
      // Add a small delay to ensure initial messages are loaded
      const connectTimer = setTimeout(() => {
        connectWebSocket();
      }, 100);
      
      return () => {
        clearTimeout(connectTimer);
        if (reconnectTimeout.current) {
          clearTimeout(reconnectTimeout.current);
        }
        if (ws.current) {
          ws.current.close();
        }
      };
    }
  }, [userId, currentChannel]);

  const sendMessage = () => {
    if (message && ws.current?.readyState === WebSocket.OPEN) {
      try {
        ws.current.send(message);
        // Add the message to the chat immediately for better UX
        const newMessage = {
          message: message,
          timestamp: new Date().toISOString(),
          userId: userId
        };
        setChat(prevChat => [...prevChat, newMessage]);
        localStorage.setItem(`lastTimestamp_${userId}_${currentChannel}`, newMessage.timestamp);
        setMessage('');
      } catch (error) {
        console.error('Error sending message:', error);
      }
    }
  };

  const handleDisconnect = () => {
    // Clear localStorage
    localStorage.removeItem('chat_userId');
    localStorage.removeItem('chat_currentChannel');
    Object.keys(localStorage).forEach(key => {
      if (key.startsWith('lastTimestamp_')) {
        localStorage.removeItem(key);
      }
    });
    
    // Close WebSocket connection
    if (reconnectTimeout.current) {
      clearTimeout(reconnectTimeout.current);
    }
    if (ws.current) {
      ws.current.close();
    }
    
    // Reset state
    setUserId('');
    setInputUserId('');
    setCurrentChannel('general');
    setChat([]);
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
        <button 
          onClick={handleDisconnect} 
          className="ml-4 bg-gray-500 hover:bg-gray-600 text-white px-4 py-2 rounded-lg"
        >
          Switch User
        </button>
      </div>

      <div className="mt-10 flex w-full max-w-5xl">
        {/* Left Sidebar - Channels */}
        <div className="w-64 pr-4 border-r">
          <div className="mb-4">
            <h2 className="text-xl font-bold mb-2">Channels</h2>
            <div className="space-y-1">
              {channels.map((channel) => (
                <button
                  key={channel}
                  onClick={() => switchChannel(channel)}
                  className={`w-full text-left p-2 rounded ${
                    currentChannel === channel ? 'bg-blue-500 text-white' : 'hover:bg-gray-200'
                  }`}
                >
                  # {channel}
                </button>
              ))}
            </div>
          </div>
          
          <div className="mt-4">
            <div className="flex">
              <input
                type="text"
                value={newChannelName}
                onChange={(e) => setNewChannelName(e.target.value)}
                className="flex-grow border rounded-l-lg p-2 text-black text-sm"
                placeholder="New channel name"
                onKeyPress={(e) => e.key === 'Enter' && createChannel()}
              />
              <button 
                onClick={createChannel}
                className="bg-green-500 text-white rounded-r-lg px-3 py-2 text-sm"
              >
                +
              </button>
            </div>
          </div>
        </div>

        {/* Chat Area */}
        <div className="flex-grow ml-4">
          <div className="mb-2">
            <h2 className="text-2xl font-bold">#{currentChannel}</h2>
            <div className={`text-sm ${isConnected ? 'text-green-500' : 'text-red-500'}`}>
              {isConnected ? 'Connected' : 'Disconnected'}
            </div>
          </div>
          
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
              disabled={!isConnected}
              placeholder={isConnected ? "Type your message..." : "Connecting..."}
            />
            <button onClick={sendMessage} className="ml-2 bg-blue-500 text-white rounded-lg px-4 py-2" disabled={!isConnected}>
              Send
            </button>
            <button 
              onClick={() => {
                isManuallyDisconnected.current = true;
                if (ws.current) {
                  ws.current.close();
                }
              }}
              className="ml-2 bg-yellow-500 hover:bg-yellow-600 text-white rounded-lg px-4 py-2"
            >
              Disconnect
            </button>
            <button 
              onClick={connectWebSocket}
              className="ml-2 bg-green-500 hover:bg-green-600 text-white rounded-lg px-4 py-2"
              disabled={isConnected}
            >
              Reconnect
            </button>
          </div>
        </div>
      </div>
    </main>
  );
}