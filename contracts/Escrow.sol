// SPDX-License-Identifier: MIT
// OPTIONAL upgrade path (not used by the default flow): on-chain escrow on Ethereum.
// The operator (your backend wallet) releases to the trader after verifying Solana delivery,
// or the user can reclaim after the deadline. Audit before using with real funds.
pragma solidity ^0.8.20;

interface IERC20 { function transferFrom(address, address, uint256) external returns (bool); function transfer(address, uint256) external returns (bool); }

contract Escrow {
    struct Lock { address user; address trader; uint256 amount; uint256 deadline; bool done; }
    IERC20 public immutable token;
    address public immutable operator;
    mapping(uint256 => Lock) public locks; // orderId => lock

    constructor(address _token, address _operator) { token = IERC20(_token); operator = _operator; }

    function lock(uint256 orderId, address trader, uint256 amount, uint256 deadline) external {
        require(locks[orderId].amount == 0, "exists");
        require(token.transferFrom(msg.sender, address(this), amount), "transfer");
        locks[orderId] = Lock(msg.sender, trader, amount, deadline, false);
    }
    function release(uint256 orderId, uint256 fee) external {
        Lock storage l = locks[orderId];
        require(msg.sender == operator && !l.done, "denied");
        l.done = true;
        require(token.transfer(l.trader, l.amount - fee), "pay");
        if (fee > 0) require(token.transfer(operator, fee), "fee");
    }
    function refund(uint256 orderId) external {
        Lock storage l = locks[orderId];
        require(!l.done && (msg.sender == operator || (msg.sender == l.user && block.timestamp > l.deadline)), "denied");
        l.done = true;
        require(token.transfer(l.user, l.amount), "refund");
    }
}
