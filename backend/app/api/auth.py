from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.database.db import get_db
from app.models import User
from app.schemas.schemas import LoginRequest, LoginResponse, UserOut
from app.security.security import (
    TOKEN_TTL_SECONDS,
    audit,
    create_token,
    get_current_user,
    verify_password,
)

router = APIRouter(prefix="/api/auth", tags=["auth"])


@router.post("/login", response_model=LoginResponse)
def login(payload: LoginRequest, db: Session = Depends(get_db)):
    user = db.query(User).filter(User.email == payload.email.lower().strip()).first()
    if user is None or not verify_password(payload.password, user.password_hash):
        audit(db, payload.email, "login_failed", entity="user")
        raise HTTPException(status_code=401, detail="Invalid email or password")
    from datetime import datetime, timezone

    user.last_login_at = datetime.now(timezone.utc).replace(tzinfo=None)
    db.commit()
    audit(db, user.email, "login_success", entity="user", entity_id=str(user.id))
    return LoginResponse(
        token=create_token(user.email, user.role, user.name),
        user=UserOut(email=user.email, name=user.name, role=user.role),
        expires_in=TOKEN_TTL_SECONDS,
    )


@router.get("/me", response_model=UserOut)
def me(user: User = Depends(get_current_user)):
    return UserOut(email=user.email, name=user.name, role=user.role)
