use anchor_lang::prelude::*;

#[error_code]
pub enum BattleError {
    #[msg("Not authorized")]
    NotAuthorized,
    #[msg("Protocol is paused")]
    Paused,
    #[msg("Math overflow")]
    MathOverflow,
    #[msg("Invalid parameter")]
    InvalidParam,
    #[msg("Invalid side (1 = A, 2 = B)")]
    InvalidSide,
    #[msg("Market is not open for trading")]
    MarketNotOpen,
    #[msg("Market is halted by admin")]
    MarketHalted,
    #[msg("Market already finalized")]
    MarketFinalized,
    #[msg("Market is not finalized yet")]
    MarketNotFinalized,
    #[msg("Stale tick: the price moved, rebuild the trade")]
    StaleTick,
    #[msg("Tick id must increase")]
    TickNotNewer,
    #[msg("Trade exceeds 10 % of pool depth")]
    TradeTooLarge,
    #[msg("House exposure cap for this market reached")]
    ExposureCapExceeded,
    #[msg("Slippage: fewer shares than min_shares_out")]
    SharesBelowMinimum,
    #[msg("Slippage: payout below min_amount_out")]
    PayoutBelowMinimum,
    #[msg("Not enough shares")]
    InsufficientShares,
    #[msg("Vault utilization cap reached")]
    VaultUtilizationFull,
    #[msg("Vault is insolvent — LP operations blocked")]
    VaultInsolvent,
    #[msg("Deposit below minimum")]
    DepositTooSmall,
    #[msg("LP position is still locked")]
    LpLocked,
    #[msg("Insufficient free liquidity for this withdrawal")]
    InsufficientFreeLiquidity,
    #[msg("Nothing to claim")]
    NothingToClaim,
    #[msg("Session expired")]
    SessionExpired,
    #[msg("Session spend cap exceeded")]
    SessionSpendExceeded,
    #[msg("Session does not match owner or signer")]
    SessionMismatch,
    #[msg("Pool would be drained")]
    PoolDrained,
    #[msg("Invalid winner")]
    InvalidWinner,
    #[msg("Battle is over: trading closed by the clock")]
    BattleOver,
    #[msg("Signed tick expired: fetch a fresh tick and rebuild the trade")]
    TickExpired,
    #[msg("Signed tick: missing or invalid keeper signature")]
    InvalidTickSignature,
    #[msg("Signed tick belongs to another market")]
    TickMarketMismatch,
    #[msg("Creator is not verified: no owner set")]
    CreatorNotVerified,
    #[msg("Creator balance has not expired yet")]
    CreatorNotExpired,
    #[msg("Creator shares of this market were already credited")]
    CreatorsAlreadyCredited,
    #[msg("Market cannot be closed yet: open, positions unclaimed or creator shares not credited")]
    MarketNotClosable,
}
