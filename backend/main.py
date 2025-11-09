from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from typing import List, Dict, Optional
import datetime
import json
import os

app = FastAPI()

# Add CORS middleware
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],  # In production, specify exact origins
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Default channel for backward compatibility
DEFAULT_CHANNEL = "general"
HISTORY_FILE = "chat_history.json"

class ChannelManager:
    def __init__(self):
        self.channels: Dict[str, Dict[str, WebSocket]] = {}  # channel_id -> {user_id -> WebSocket}
        self.channel_messages: Dict[str, List[Dict]] = {}    # channel_id -> messages
        self.user_channels: Dict[str, str] = {}              # user_id -> current_channel
        
        # Load existing messages for default channel (backward compatibility)
        if os.path.exists(HISTORY_FILE):
            try:
                with open(HISTORY_FILE, "r") as f:
                    self.channel_messages[DEFAULT_CHANNEL] = json.load(f)
            except (json.JSONDecodeError, FileNotFoundError):
                self.channel_messages[DEFAULT_CHANNEL] = []
        else:
            self.channel_messages[DEFAULT_CHANNEL] = []

    def create_channel(self, channel_id: str) -> bool:
        """Create a new channel"""
        if channel_id not in self.channels:
            self.channels[channel_id] = {}
            self.channel_messages[channel_id] = []
            return True
        return False

    def get_channels(self) -> List[str]:
        """Get list of all channels"""
        return list(self.channels.keys())

    async def connect(self, websocket: WebSocket, user_id: str, channel_id: str = DEFAULT_CHANNEL):
        """Connect user to a channel"""
        await websocket.accept()
        print(f"User {user_id} connected to channel {channel_id}")
        
        # Create channel if it doesn't exist
        if channel_id not in self.channels:
            self.create_channel(channel_id)
            print(f"Created new channel: {channel_id}")
        
        # Add user to channel
        self.channels[channel_id][user_id] = websocket
        self.user_channels[user_id] = channel_id
        print(f"User {user_id} added to channel {channel_id}. Total users in channel: {len(self.channels[channel_id])}")

    def disconnect(self, user_id: str):
        """Disconnect user from their channel"""
        if user_id in self.user_channels:
            channel_id = self.user_channels[user_id]
            print(f"User {user_id} disconnecting from channel {channel_id}")
            if channel_id in self.channels and user_id in self.channels[channel_id]:
                del self.channels[channel_id][user_id]
                print(f"User {user_id} removed from channel {channel_id}")
            del self.user_channels[user_id]
            print(f"User {user_id} disconnected. Remaining users in channel {channel_id}: {len(self.channels.get(channel_id, {}))}")

    async def broadcast_to_channel(self, message: str, sender_id: str, channel_id: str):
        """Broadcast message to specific channel"""
        message_with_timestamp = {
            "message": message,
            "timestamp": datetime.datetime.now().isoformat(),
            "userId": sender_id,
            "channelId": channel_id
        }
        
        # Store message in channel history
        if channel_id not in self.channel_messages:
            self.channel_messages[channel_id] = []
        self.channel_messages[channel_id].append(message_with_timestamp)
        
        # Save to file for default channel (backward compatibility)
        if channel_id == DEFAULT_CHANNEL:
            try:
                with open(HISTORY_FILE, "w") as f:
                    json.dump(self.channel_messages[channel_id], f)
            except Exception as e:
                print(f"Error saving to history file: {e}")
        
        # Broadcast to all users in channel, including the sender
        if channel_id in self.channels:
            print(f"Broadcasting message to {len(self.channels[channel_id])} users in channel {channel_id}")
            disconnected_users = []
            for user_id, connection in self.channels[channel_id].items():
                try:
                    await connection.send_text(json.dumps(message_with_timestamp))
                    print(f"Message sent to user {user_id}")
                except Exception as e:
                    print(f"Error sending message to {user_id}: {e}")
                    disconnected_users.append(user_id)
            
            # Remove disconnected users
            for user_id in disconnected_users:
                if user_id in self.channels[channel_id]:
                    del self.channels[channel_id][user_id]
                if user_id in self.user_channels:
                    del self.user_channels[user_id]
            print(f"Removed {len(disconnected_users)} disconnected users from channel {channel_id}")

    async def send_channel_history(self, websocket: WebSocket, channel_id: str, last_timestamp_str: Optional[str] = None):
        """Send channel history to websocket"""
        messages = self.channel_messages.get(channel_id, [])
        print(f"Sending {len(messages)} messages to user in channel {channel_id}")
        
        if last_timestamp_str:
            try:
                last_timestamp = datetime.datetime.fromisoformat(last_timestamp_str)
                filtered_messages = [msg for msg in messages if datetime.datetime.fromisoformat(msg["timestamp"]) > last_timestamp]
                print(f"Filtering messages. Last timestamp: {last_timestamp_str}. Sending {len(filtered_messages)} messages.")
            except ValueError:
                # Invalid timestamp format, send all messages
                filtered_messages = messages
                print("Invalid timestamp format, sending all messages")
        else:
            filtered_messages = messages
            print("No timestamp provided, sending all messages")
            
        for msg in filtered_messages:
            try:
                await websocket.send_text(json.dumps(msg))
                print(f"Sent message to user: {msg['message'][:50]}...")
            except Exception as e:
                print(f"Error sending message to user: {e}")
                break

# Global channel manager
channel_manager = ChannelManager()

# Backward compatibility endpoint
@app.websocket("/ws/{user_id}")
async def websocket_endpoint(websocket: WebSocket, user_id: str):
    """Backward compatibility endpoint - connects to default channel"""
    await channel_manager.connect(websocket, user_id, DEFAULT_CHANNEL)
    try: 
        # Try to receive initial sync message
        try:
            data = await websocket.receive_text()
            try:
                payload = json.loads(data)
                if payload.get("type") == "sync":
                    last_timestamp_str = payload.get("timestamp")
                    await channel_manager.send_channel_history(websocket, DEFAULT_CHANNEL, last_timestamp_str)
            except json.JSONDecodeError:
                # If data is not valid JSON, treat as a regular message
                await channel_manager.broadcast_to_channel(data, user_id, DEFAULT_CHANNEL)
        except WebSocketDisconnect:
            # If no sync message, continue with normal operation
            pass

        while True:
            data = await websocket.receive_text()
            await channel_manager.broadcast_to_channel(data, user_id, DEFAULT_CHANNEL)
    except WebSocketDisconnect:
        channel_manager.disconnect(user_id)
    except Exception as e:
        print(f"Unexpected error in WebSocket connection: {e}")
        channel_manager.disconnect(user_id)

# New channel-aware endpoint
@app.websocket("/ws/{channel_id}/{user_id}")
async def websocket_channel_endpoint(websocket: WebSocket, channel_id: str, user_id: str):
    """Channel-aware WebSocket endpoint"""
    await channel_manager.connect(websocket, user_id, channel_id)
    try:
        # Try to receive initial sync message
        try:
            data = await websocket.receive_text()
            try:
                payload = json.loads(data)
                if payload.get("type") == "sync":
                    last_timestamp_str = payload.get("timestamp")
                    await channel_manager.send_channel_history(websocket, channel_id, last_timestamp_str)
            except json.JSONDecodeError:
                # If data is not valid JSON, treat as a regular message
                await channel_manager.broadcast_to_channel(data, user_id, channel_id)
        except WebSocketDisconnect:
            # If no sync message, continue with normal operation
            pass

        while True:
            data = await websocket.receive_text()
            await channel_manager.broadcast_to_channel(data, user_id, channel_id)
    except WebSocketDisconnect:
        channel_manager.disconnect(user_id)
    except Exception as e:
        print(f"Unexpected error in WebSocket connection: {e}")
        channel_manager.disconnect(user_id)

# API endpoints for channel management
@app.post("/channels/{channel_id}")
async def create_channel(channel_id: str):
    """Create a new channel"""
    try:
        success = channel_manager.create_channel(channel_id)
        if success:
            return {"status": "success", "message": f"Channel '{channel_id}' created"}
        else:
            return {"status": "error", "message": f"Channel '{channel_id}' already exists"}
    except Exception as e:
        print(f"Error creating channel {channel_id}: {e}")
        return {"status": "error", "message": f"Failed to create channel: {str(e)}"}

@app.get("/channels")
async def list_channels():
    """List all channels"""
    try:
        channels = channel_manager.get_channels()
        return {"channels": channels}
    except Exception as e:
        print(f"Error listing channels: {e}")
        return {"channels": []}

@app.get("/channels/{channel_id}/messages")
async def get_channel_messages(channel_id: str):
    """Get messages for a specific channel"""
    try:
        messages = channel_manager.channel_messages.get(channel_id, [])
        return {"messages": messages}
    except Exception as e:
        print(f"Error fetching messages for channel {channel_id}: {e}")
        return {"messages": []}

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8001)