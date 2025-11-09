from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from typing import List, Dict
import datetime
import json
import os

app = FastAPI()

HISTORY_FILE = "chat_history.json"

class ConnectionManager:
    def __init__(self):
        self.active_connections: Dict[str, WebSocket] = {}
        self.messages: List[Dict] = []
        if os.path.exists(HISTORY_FILE):
            with open(HISTORY_FILE, "r") as f:
                self.messages = json.load(f)

    async def connect(self, websocket: WebSocket, user_id: str):
        await websocket.accept()
        self.active_connections[user_id] = websocket

    def disconnect(self, user_id: str):
        if user_id in self.active_connections:
            del self.active_connections[user_id]

    async def broadcast(self, message: str, sender_id: str):
        message_with_timestamp = {
            "message": message,
            "timestamp": datetime.datetime.now().isoformat(),
            "userId": sender_id
        }
        self.messages.append(message_with_timestamp)
        with open(HISTORY_FILE, "w") as f:
            json.dump(self.messages, f)
        for user_id, connection in self.active_connections.items():
            await connection.send_text(json.dumps(message_with_timestamp))

manager = ConnectionManager()

@app.websocket("/ws/{user_id}")
async def websocket_endpoint(websocket: WebSocket, user_id: str):
    await manager.connect(websocket, user_id)
    try:
        # On connection, send chat history if requested
        data = await websocket.receive_text()
        payload = json.loads(data)
        if payload.get("type") == "sync":
            last_timestamp_str = payload.get("timestamp")
            if last_timestamp_str:
                last_timestamp = datetime.datetime.fromisoformat(last_timestamp_str)
                missed_messages = [msg for msg in manager.messages if datetime.datetime.fromisoformat(msg["timestamp"]) > last_timestamp]
                for msg in missed_messages:
                    await websocket.send_text(json.dumps(msg))
            else:
                # If no timestamp, send all history
                for msg in manager.messages:
                    await websocket.send_text(json.dumps(msg))


        while True:
            data = await websocket.receive_text()
            await manager.broadcast(f"{data}", user_id)
    except WebSocketDisconnect:
        manager.disconnect(user_id)

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8001)
