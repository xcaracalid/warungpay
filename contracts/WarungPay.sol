// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// @title WarungPay — agent-payable F&B invoices with Confirmation of Payee
/// @notice A small merchant ("warung") registers a payee name, issues invoices
///         in tUSD8, and a payer agent verifies the payee (Confirmation of
///         Payee) before paying the exact invoice amount — directly, or
///         gaslessly via an EIP-3009 signed authorization relayed by a third
///         party. Written for the QDay Aevum Builder Challenge #1 (chain 44005).

interface IERC20 {
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
    function transfer(address to, uint256 amount) external returns (bool);
    function balanceOf(address account) external view returns (uint256);
}

interface IEIP3009 {
    function receiveWithAuthorization(
        address from,
        address to,
        uint256 value,
        uint256 validAfter,
        uint256 validBefore,
        bytes32 nonce,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external;
}

contract WarungPay {
    uint8 public constant STATUS_OPEN = 0;
    uint8 public constant STATUS_PAID = 1;
    uint8 public constant STATUS_CANCELLED = 2;

    IERC20 public immutable token;

    struct Invoice {
        address merchant;
        uint256 amount; // tUSD8 base units (6 decimals)
        string memo;
        uint8 status;
        address payer;
        uint64 createdAt;
    }

    // --- Confirmation of Payee directory (name -> address lives in-contract,
    //     because QDay's ERC-8004 registry is not open for this challenge) ---
    mapping(address => string) private _payeeNames;
    mapping(address => bool) public isRegisteredPayee;

    mapping(uint256 => Invoice) private _invoices;
    uint256 public invoiceCount;

    bool private _locked;

    event PayeeRegistered(address indexed account, string name);
    event InvoiceCreated(uint256 indexed invoiceId, address indexed merchant, uint256 amount, string memo);
    event InvoicePaid(uint256 indexed invoiceId, address indexed payer, address indexed merchant, uint256 amount, bool gasless);
    event InvoiceCancelled(uint256 indexed invoiceId);

    modifier nonReentrant() {
        require(!_locked, "reentrant call");
        _locked = true;
        _;
        _locked = false;
    }

    constructor(address token_) {
        require(token_ != address(0), "token is zero address");
        token = IERC20(token_);
    }

    // ------------------------------------------------------------------ CoP

    /// @notice Register (or update) the display name bound to your address.
    ///         This name is what payers check before paying you.
    function registerPayee(string calldata name) external {
        bytes memory b = bytes(name);
        require(b.length >= 1 && b.length <= 64, "name must be 1..64 chars");
        _payeeNames[msg.sender] = name;
        isRegisteredPayee[msg.sender] = true;
        emit PayeeRegistered(msg.sender, name);
    }

    function payeeNameOf(address account) external view returns (string memory) {
        return _payeeNames[account];
    }

    /// @notice Confirmation of Payee: does `account` hold exactly the payee
    ///         name the payer expects? Agents must call this (or read
    ///         payeeNameOf) before signing any payment.
    function verifyPayee(address account, string calldata expectedName) external view returns (bool) {
        if (!isRegisteredPayee[account]) return false;
        return keccak256(bytes(_payeeNames[account])) == keccak256(bytes(expectedName));
    }

    // -------------------------------------------------------------- invoices

    /// @notice Issue an invoice. Only registered payees can issue invoices,
    ///         so every invoice has CoP data behind it.
    function createInvoice(uint256 amount, string calldata memo) external returns (uint256 invoiceId) {
        require(isRegisteredPayee[msg.sender], "register as payee first");
        require(amount > 0, "amount must be positive");
        invoiceId = invoiceCount++;
        _invoices[invoiceId] = Invoice({
            merchant: msg.sender,
            amount: amount,
            memo: memo,
            status: STATUS_OPEN,
            payer: address(0),
            createdAt: uint64(block.timestamp)
        });
        emit InvoiceCreated(invoiceId, msg.sender, amount, memo);
    }

    function cancelInvoice(uint256 invoiceId) external {
        Invoice storage inv = _invoices[invoiceId];
        require(inv.merchant == msg.sender, "not your invoice");
        require(inv.status == STATUS_OPEN, "invoice not open");
        inv.status = STATUS_CANCELLED;
        emit InvoiceCancelled(invoiceId);
    }

    function getInvoice(uint256 invoiceId) external view returns (Invoice memory) {
        require(invoiceId < invoiceCount, "no such invoice");
        return _invoices[invoiceId];
    }

    /// @notice The EIP-3009 nonce that binds a gasless payment to exactly one
    ///         invoice of this contract. A signature made for one invoice can
    ///         never be replayed against another.
    function authorizationNonce(uint256 invoiceId) public view returns (bytes32) {
        return keccak256(abi.encode(address(this), invoiceId));
    }

    // -------------------------------------------------------------- payments

    /// @notice Pay an open invoice with a prior ERC-20 approval. The amount is
    ///         taken from the invoice itself — a payer cannot underpay, and a
    ///         dust payment cannot mark an invoice as paid.
    function payInvoice(uint256 invoiceId) external nonReentrant {
        Invoice storage inv = _openInvoice(invoiceId);
        inv.status = STATUS_PAID;
        inv.payer = msg.sender;
        require(token.transferFrom(msg.sender, inv.merchant, inv.amount), "transferFrom failed");
        emit InvoicePaid(invoiceId, msg.sender, inv.merchant, inv.amount, false);
    }

    /// @notice Gasless payment: the payer signs an EIP-3009
    ///         ReceiveWithAuthorization off-chain (no gas, no approval tx) and
    ///         anyone — typically a relayer — submits it here. Funds move
    ///         payer -> this contract -> merchant, amount fixed by the invoice.
    function payInvoiceWithAuthorization(
        uint256 invoiceId,
        address from,
        uint256 validAfter,
        uint256 validBefore,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external nonReentrant {
        Invoice storage inv = _openInvoice(invoiceId);
        inv.status = STATUS_PAID;
        inv.payer = from;
        IEIP3009(address(token)).receiveWithAuthorization(
            from,
            address(this),
            inv.amount,
            validAfter,
            validBefore,
            authorizationNonce(invoiceId),
            v,
            r,
            s
        );
        require(token.transfer(inv.merchant, inv.amount), "payout failed");
        emit InvoicePaid(invoiceId, from, inv.merchant, inv.amount, true);
    }

    function _openInvoice(uint256 invoiceId) internal view returns (Invoice storage inv) {
        require(invoiceId < invoiceCount, "no such invoice");
        inv = _invoices[invoiceId];
        require(inv.status == STATUS_OPEN, "invoice not open");
    }
}
