// SPDX-License-Identifier: MIT
pragma solidity ^0.8.19;

/// @title FedrokAnchor
/// @notice Write-once registry of dataset fingerprints (Merkle roots) for Fedrok
///         data anchoring. Only the root, a public reference, a row count and the
///         reporting period go on-chain. Source records, customer names and staff
///         IDs stay off-chain with the data owner.
/// @dev    Works on any EVM chain, including a Hyperledger Besu network.
///         Keep the EVM target at "london" or later as your Besu genesis allows.
contract FedrokAnchor {
    struct Anchor {
        bytes32 root;       // Merkle root of the validated dataset (SHA-256, see core.js)
        uint64 timestamp;   // block time when anchored
        uint32 rowCount;    // number of accepted records
        address submitter;  // account that anchored it
        string period;      // reporting period, e.g. "2026-11"
    }

    address public owner;
    mapping(address => bool) public submitters;
    mapping(bytes32 => Anchor) private anchors; // key: keccak256(bytes(ref))
    uint256 public anchorCount;

    event Anchored(bytes32 indexed refHash, string ref, bytes32 root, uint32 rowCount, string period, address indexed submitter, uint64 timestamp);
    event SubmitterSet(address indexed account, bool allowed);
    event OwnershipTransferred(address indexed from, address indexed to);

    error NotOwner();
    error NotSubmitter();
    error AlreadyAnchored(string ref);
    error EmptyRoot();

    modifier onlyOwner() { if (msg.sender != owner) revert NotOwner(); _; }

    constructor() {
        owner = msg.sender;
        submitters[msg.sender] = true;
        emit OwnershipTransferred(address(0), msg.sender);
        emit SubmitterSet(msg.sender, true);
    }

    function setSubmitter(address account, bool allowed) external onlyOwner {
        submitters[account] = allowed;
        emit SubmitterSet(account, allowed);
    }

    function transferOwnership(address to) external onlyOwner {
        emit OwnershipTransferred(owner, to);
        owner = to;
    }

    /// @notice Anchor a dataset root under a unique reference such as "FDK-GTS-2026-11-001".
    ///         A reference can be anchored once; corrections get a new reference.
    function anchor(string calldata ref, bytes32 root, uint32 rowCount, string calldata period) external {
        if (!submitters[msg.sender]) revert NotSubmitter();
        if (root == bytes32(0)) revert EmptyRoot();
        bytes32 key = keccak256(bytes(ref));
        if (anchors[key].timestamp != 0) revert AlreadyAnchored(ref);
        anchors[key] = Anchor(root, uint64(block.timestamp), rowCount, msg.sender, period);
        anchorCount++;
        emit Anchored(key, ref, root, rowCount, period, msg.sender, uint64(block.timestamp));
    }

    function getAnchor(string calldata ref) external view returns (bytes32 root, uint64 timestamp, uint32 rowCount, address submitter, string memory period) {
        Anchor storage a = anchors[keccak256(bytes(ref))];
        return (a.root, a.timestamp, a.rowCount, a.submitter, a.period);
    }

    /// @notice True when `root` equals the root anchored under `ref`.
    function verify(string calldata ref, bytes32 root) external view returns (bool) {
        Anchor storage a = anchors[keccak256(bytes(ref))];
        return a.timestamp != 0 && a.root == root;
    }
}
